import express from "express";
import http from "http";
import { Server } from "socket.io";
import cors from "cors";
import { matchMakingService } from "./service/matchmaking.service.js";
const app = express();
app.use(cors());
app.use(express.json());
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "http://localhost:5173",
        methods: ["GET", "POST"],
    },
});
io.on("connection", (socket) => {
    const username = socket.handshake.query.username;
    console.log(`User connected: ${username} (${socket.id})`);
    socket.on("find_match", (data) => {
        matchMakingService.addToQueue(socket, { name: username || data.name }, io);
    });
    socket.on("shoot", ({ roomId, force }) => {
        matchMakingService.handleShot(roomId, force);
    });
    socket.on("move_striker", ({ roomId, x }) => {
        matchMakingService.handleStrikerMove(roomId, x, io);
    });
    socket.on("disconnect", () => {
        console.log(`User disconnected: ${username}`);
        matchMakingService.handleDisconnect(socket.id);
    });
});
const PORT = process.env.PORT || 5001;
server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
