//node /var/www/html/RP5/server/keyserver.js
//sudo rfcomm bind /dev/rfcomm0  E0:5A:1B:E2:CB:36

// This script reads data from a serial port and broadcasts it to WebSocket clients

const { SerialPort } = require("serialport");
const { ReadlineParser } = require("@serialport/parser-readline");
const WebSocket = require("ws");
const { exec } = require("child_process");
const os = require("os");

const platform = os.platform();
const isWindows = platform === "win32";

// Default MAC address
const defaultMacAddress = "E0:5A:1B:E2:CB:36";
const macAddress = process.argv[2] || defaultMacAddress;
const enableBluetooth = false;

// Add these functions after the platform detection code
async function findAvailablePort() {
  try {
    const ports = await SerialPort.list();
    console.log("Scanning available ports:");
    for (const port of ports) {
      console.log(
        `Found port: ${port.path} - ${
          port.manufacturer || "Unknown manufacturer"
        }`
      );
    }
    return ports;
  } catch (err) {
    console.error("Error scanning ports:", err);
    return [];
  }
}

// Modified getDefaultSerialPath function
const getDefaultSerialPath = () => {
  if (isWindows) {
    return "COM3"; // This will be used as fallback
  }
  return "/dev/ttyUSB0";
};

// Bluetooth connection setup based on platform
if (enableBluetooth && !isWindows) {
  const command = `sudo rfcomm bind /dev/rfcomm0 ${macAddress}`;
  exec(command, (error, stdout, stderr) => {
    if (error) {
      console.error(`Error: ${error.message}`);
      return;
    }
    if (stderr) {
      console.error(`Stderr: ${stderr}`);
      return;
    }
    console.log(`Output: ${stdout}`);
  });
}

// Replace the serialPort initialization with this
let serialPort = null;
let currentPort = null;
let hasListeners = false; // Add this flag

// Modified tryConnectToPort function
async function tryConnectToPort(portPath) {
  return new Promise((resolve) => {
    const port = new SerialPort({
      path: portPath,
      baudRate: 115200,
      autoOpen: false,
    });

    port.open((err) => {
      if (err) {
        console.log(`Failed to open ${portPath}: ${err.message}`);
        resolve(false);
      } else {
        console.log(`Successfully connected to ${portPath}`);
        if (serialPort) {
          hasListeners = false; // Reset flag when switching ports
          serialPort.close();
        }
        serialPort = port;
        currentPort = portPath;
        setupSerialListeners(); // Set up listeners after successful connection
        resolve(true);
      }
    });
  });
}

let bluetoothPort;
if (enableBluetooth) {
  const bluetoothPath = isWindows ? "COM4" : "/dev/rfcomm0";
  bluetoothPort = new SerialPort({
    path: bluetoothPath,
    baudRate: 115200,
    autoOpen: false,
  });
}

// Function to list available serial ports
async function listSerialPorts() {
  try {
    const ports = await SerialPort.list();
    console.log("Available serial ports:");
    ports.forEach((port) => {
      console.log(
        `${port.path}\t${port.manufacturer || "Unknown manufacturer"}`
      );
    });
  } catch (err) {
    console.error("Error listing ports:", err);
  }
}

// List available ports on startup
listSerialPorts();

// Serial Data Parsers
let serialParser = null;
const bluetoothParser = enableBluetooth
  ? bluetoothPort.pipe(new ReadlineParser({ delimiter: "\n" }))
  : null;

// Replace the openSerialPorts function with this
async function openSerialPorts() {
  // If already connected, check if connection is still good
  if (serialPort && serialPort.isOpen) {
    return;
  }
  hasListeners = false; // Reset flag when reconnecting

  const ports = await findAvailablePort();

  // Try each found port
  for (const port of ports) {
    const success = await tryConnectToPort(port.path);
    if (success) {
      // Set up the parser for the new connection
      serialParser = serialPort.pipe(new ReadlineParser({ delimiter: "\n" }));
      setupSerialListeners();
      return;
    }
  }

  // If no ports worked, try the default as fallback
  if (!serialPort || !serialPort.isOpen) {
    console.log("No ports connected, trying default port...");
    await tryConnectToPort(getDefaultSerialPath());
  }
}

// Modified setupSerialListeners function to handle all serial port events
function setupSerialListeners() {
  if (!serialPort || hasListeners) return;

  // Remove any existing listeners
  serialPort.removeAllListeners("open");
  serialPort.removeAllListeners("error");
  if (serialParser) {
    serialParser.removeAllListeners("data");
  }

  serialPort.on("open", () => {
    console.log("Serial port open");
  });

  serialPort.on("error", (err) => {
    console.error("Serial port error:", err.message);
    serialPort = null; // Reset the port on error
    hasListeners = false; // Reset the flag when connection is lost
  });

  serialParser = serialPort.pipe(new ReadlineParser({ delimiter: "\n" }));

  serialParser.on("data", (data) => {
    console.log(`SERIAL: ${data}`);
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ data }));
      }
    });
  });

  hasListeners = true; // Set the flag after listeners are set up
}

// Periodically check if the serial ports are available
setInterval(openSerialPorts, 5000);

// WebSocket server setup
const wss = new WebSocket.Server({ port: 8080 }, () => {
  console.log("WebSocket server is running on ws://localhost:8080");
});

// Handle WebSocket connections
wss.on("connection", (ws) => {
  console.log("Client connected via WebSocket");

  // Send a welcome message to the client
  // ws.send(
  //   JSON.stringify({ type: "info", message: "Connected to WebSocket server" })
  // );

  // Handle messages from the client
  ws.on("message", (message) => {
    const messageString = message.toString();
    //console.log("Message from client:", messageString);

    // Extract data from the message
    //const parsedMessage = JSON.parse(messageString);
    //const dataToSend = parsedMessage;

    sendDataToSerialPorts(messageString);
    message = "";

    // Ensure dataToSend is a string or buffer
    // if (typeof dataToSend === "string" || Buffer.isBuffer(dataToSend)) {
    //   // Send data to both serial and Bluetooth ports
    // } else {
    //   console.error("Invalid data type for serial port:", typeof dataToSend);
    // }
  });

  // Handle client disconnection
  ws.on("close", () => {
    console.log("Client disconnected");
  });
});

// Modify the sendDataToSerialPorts function
function sendDataToSerialPorts(data) {
  const dataWithNewLine = `${data}\n`;

  if (serialPort && serialPort.isOpen) {
    serialPort.write(dataWithNewLine, (err) => {
      if (err) {
        console.error("Error writing to serial port:", err.message);
        serialPort = null; // Reset on error
      } else {
        console.log("Data sent to serial port:", dataWithNewLine);
      }
    });
  }

  if (enableBluetooth && bluetoothPort.isOpen) {
    bluetoothPort.write(dataWithNewLine, (err) => {
      if (err) {
        return console.error("Error writing to Bluetooth port:", err.message);
      }
      console.log("Data sent to Bluetooth port:", dataWithNewLine);
    });
  }
}

// Handle incoming data from the Bluetooth serial port
if (enableBluetooth) {
  bluetoothParser.on("data", (data) => {
    console.log("SERIAL: Received data from Bluetooth serial port:", data);

    // Print the message on screen
    console.log(`SERIAL: ${data}`);

    // Broadcast the data to all connected WebSocket clients
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ type: "keypress", data }));
      }
    });
  });

  bluetoothPort.on("open", () => {
    console.log("Bluetooth serial port open");
  });

  bluetoothPort.on("error", (err) => {
    console.error("Bluetooth serial port error:", err.message);
  });
}
