let io = null;

const initSocket = (server) => {
  // Prevent duplicate initialization
  if (io) {
    return io;
  }

  const { Server } = require("socket.io");

  io = new Server(server, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"],
    },
  });

  io.on("connection", (socket) => {
    console.log("✅ User Connected:", socket.id);

    // Join rooms
    socket.on("join", (data) => {
      try {
        if (!data) return;

        // Support old format: socket.emit("join", userId)
        if (typeof data === "string") {
          socket.join(data.toString());
          console.log(`Joined User Room: ${data}`);
          return;
        }

        const { userId, companyId, role } = data;

        if (userId) {
          socket.join(userId.toString());
          console.log(`Joined User Room: ${userId}`);
        }

        if (companyId) {
          socket.join(companyId.toString());
          console.log(`Joined Company Room: ${companyId}`);
        }

        if (role) {
          socket.join(role.toUpperCase());
          console.log(`Joined Role Room: ${role.toUpperCase()}`);
        }
      } catch (err) {
        console.log("Join Error:", err.message);
      }
    });

    socket.on("disconnect", () => {
      console.log("❌ User Disconnected:", socket.id);
    });
  });

  console.log("✅ Socket Initialized");

  return io;
};

// Safe getter
const getIO = () => {
  if (!io) {
    throw new Error(
      "Socket.IO has not been initialized. Call initSocket(server) first."
    );
  }

  return io;
};

module.exports = {
  initSocket,
  getIO,
};
