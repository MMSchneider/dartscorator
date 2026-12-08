/*
 * Dart Scorator - Your darts night, on the big screen.
 * Copyright (C) 2026 Mike Schneider
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

const { SerialPort } = require("serialport");
const { ReadlineParser } = require("@serialport/parser-readline");

// List available ports
SerialPort.list().then((ports) => {
  console.log("Available ports:");
  ports.forEach((port) => {
    console.log(port.path);
  });
});

// Serial Port Configuration
const serialPort = new SerialPort({
  path: "/dev/ttyAMA10", // Replace with your serial port path
  baudRate: 115200,
  dataBits: 8,
  parity: "none",
  stopBits: 1,
  flowControl: false,
  autoOpen: false,
});

const parser = new ReadlineParser({ delimiter: "\n" });
serialPort.pipe(parser);

// Open serial port
serialPort.open((err) => {
  if (err) {
    console.error("Error opening port:", err.message);
    return;
  }
  console.log("Serial port opened");
});

// Event handlers
serialPort.on("open", () => {
  console.log("Serial port open and ready");
});

serialPort.on("error", (err) => {
  console.error("Serial port error:", err.message);
});

parser.on("data", (data) => {
  console.log("Received data:", data);
});

// Handle process termination
process.on("SIGTERM", () => {
  console.log("Closing serial port");
  serialPort.close();
  process.exit(0);
});
