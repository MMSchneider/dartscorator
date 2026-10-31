const express = require("express");
const fs = require("fs");
const path = require("path");
const http = require("http");
const { Server } = require("socket.io");
const { spawn } = require("child_process");

const app = express();

// CORS middleware
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*"); // Allow all origins (or specify your origin)
  res.header("Access-Control-Allow-Methods", "GET,POST,OPTIONS,PUT,DELETE");
  res.header(
    "Access-Control-Allow-Headers",
    "Origin, X-Requested-With, Content-Type, Accept"
  );
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});

const server = http.createServer(app);
const io = new Server(server); // attach Socket.IO

const PORT = 3000;

// Log the running OS
const isWindows = process.platform === "win32";
console.log(`Running on ${isWindows ? "Windows" : "Linux/Unix"}`);

app.use(express.json({ limit: "10mb" }));

// Move the /stream-proxy route definition before the static middleware
app.get("/stream-proxy", (req, res) => {
  console.log("Stream proxy requested");
  res.setHeader(
    "Content-Type",
    "multipart/x-mixed-replace; boundary=--myboundary"
  );
  const streamReq = http.get("http://localhost:8083/stream", (streamRes) => {
    console.log("Got response from ustreamer");
    streamRes.pipe(res);
  });
  streamReq.on("error", (err) => {
    console.error("Stream proxy error:", err);
    res.status(500).end();
  });
  req.on("close", () => {
    console.log("Client disconnected");
    streamReq.destroy();
  });
});

app.use(express.static(path.join(__dirname, "public")));

// Ensure trainingImages directory exists (using path.join works cross-platform)
const trainingImageDir = path.join(__dirname, "trainingImages");
if (!fs.existsSync(trainingImageDir)) {
  fs.mkdirSync(trainingImageDir);
}

// Start ustreamer as a subprocess from the server
const ustreamer = spawn("ustreamer", [
  "-d",
  "/dev/video0",
  "-r",
  "800x600",
  "-f",
  "30",
  "-p",
  "8083",
  "--rotate",
  "180", // Flip the camera horizontally
  "--allow-origin",
  "*", // Add CORS header
]);

ustreamer.stdout.on("data", (data) => {
  console.log(`ustreamer stdout: ${data}`);
});

ustreamer.stderr.on("data", (data) => {
  console.error(`ustreamer stderr: ${data}`);
});

ustreamer.on("close", (code) => {
  console.log(`ustreamer process exited with code ${code}`);
});

app.post("/capture", (req, res) => {
  console.log("Capture request received");
  const { image, score1, score2, score3 } = req.body;
  if (!image) {
    return res.status(400).send("No image provided");
  }
  // Remove the base64 header if present
  const base64Data = image.replace(/^data:image\/png;base64,/, "");
  const filename = `capture_${Date.now()}.png`;
  const filePath = path.join(trainingImageDir, filename);

  console.log(`Saving image as ${filename}`);
  console.log(`Scores: ${score1}, ${score2}, ${score3}`);
  console.log(`Image length: ${base64Data.length}`);
  console.log(`Image data: ${base64Data.substring(0, 100)}...`);

  fs.writeFile(filePath, base64Data, "base64", (err) => {
    if (err) {
      console.error(err);
      return res.status(500).send("Error saving image");
    }
    // Save metadata with dart scores for training purposes
    const meta = { scores: [score1, score2, score3] };
    const metaFilename = filename.replace(".png", ".json");
    const metaFilePath = path.join(trainingImageDir, metaFilename);
    fs.writeFile(metaFilePath, JSON.stringify(meta), (err2) => {
      if (err2) {
        console.error(err2);
        return res.status(500).send("Error saving metadata");
      }
      res.send(`Image saved as ${filename} with metadata`);
    });
  });
});

// Global variable to store latest throws
let latestThrows = {
  dart1: "",
  dart1Text: "",
  dart2: "",
  dart2Text: "",
  dart3: "",
  dart3Text: "",
};

// Add reset-throws endpoint
app.post("/reset-throws", (req, res) => {
  latestThrows = {
    dart1: "",
    dart1Text: "",
    dart2: "",
    dart2Text: "",
    dart3: "",
    dart3Text: "",
  };
  io.emit("latestThrows", latestThrows);
  res.send("Throws reset");
});

// Update the /throw endpoint to use latestThrows
app.post("/throw", (req, res) => {
  const { throwNumber, throwValue, throwText } = req.body;
  if (throwNumber === undefined || throwValue === undefined) {
    return res.status(400).send("Invalid throw data");
  }

  // Update latestThrows with both value and text
  if (throwNumber === 1) {
    latestThrows.dart1 = throwValue;
    latestThrows.dart1Text = throwText;
  }
  if (throwNumber === 2) {
    latestThrows.dart2 = throwValue;
    latestThrows.dart2Text = throwText;
  }
  if (throwNumber === 3) {
    latestThrows.dart3 = throwValue;
    latestThrows.dart3Text = throwText;
  }

  console.log("Updated throws:", latestThrows);
  io.emit("latestThrows", latestThrows);
  res.send("Throw received");
});

server.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
