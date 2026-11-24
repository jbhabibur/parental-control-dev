import "./config/dotenv.js";

import { createServer } from "node:http";

import app from "./app.js";
import { connectDatabase } from "./config/database.js";
import env from "./config/dotenv.js";
import initializeSocket from "./config/socket.js";

const startServer = async () => {
  try {
    // Connect database first
    await connectDatabase();

    // Create HTTP server
    const httpServer = createServer(app);

    // Initialize Socket.IO
    const io = initializeSocket(httpServer);

    // Make Socket.IO available to Express controllers
    app.set("io", io);

    // Start HTTP + Socket.IO server
    httpServer.listen(env.PORT, () => {
      console.log("--------------------------------");
      console.log("Parental Control Backend");
      console.log(`[SUCCESS] Server is running on port ${env.PORT}`);
      console.log(`Local URL: http://localhost:${env.PORT}`);
      console.log("[SUCCESS] Socket.IO initialized");
      console.log("--------------------------------");
    });

    // Handle server errors
    httpServer.on("error", (error) => {
      console.error("HTTP Server Error:", error);
      process.exit(1);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
};

startServer();
