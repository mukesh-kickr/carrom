import { Socket, Server } from "socket.io";
import { v4 as uuidv4 } from "uuid";
import { GamePhysics } from "./physicsEngine.js";
class MatchMakingService {
    waitingQueue = [];
    activeRooms = new Map();
    addToQueue(socket, userInfo, io) {
        if (this.waitingQueue.find((p) => p.socketId === socket.id)) {
            return;
        }
        const player = {
            socketId: socket.id,
            name: userInfo.name || `Guest-${socket.id.slice(0, 4)}`,
        };
        this.waitingQueue.push(player);
        console.log(`${player.name} joined queue. Waiting: ${this.waitingQueue.length}`);
        if (this.waitingQueue.length >= 2) {
            console.log("Match found! Creating room...");
            const p1 = this.waitingQueue.shift();
            const p2 = this.waitingQueue.shift();
            this.createRoom(p1, p2, io);
        }
    }
    createRoom(p1, p2, io) {
        const roomId = uuidv4();
        p1.color = "white";
        p2.color = "black";
        const onPhysicsUpdate = (data) => {
            io.to(roomId).emit("update_physics", data);
        };
        const onTurnEnd = (events) => {
            const room = this.activeRooms.get(roomId);
            if (!room || !room.physics)
                return;
            const currentTurnId = room.gameState.turn;
            const currentPlayer = room.players.find((p) => p.socketId === currentTurnId);
            const myColor = currentPlayer?.color;
            const opponentColor = myColor === "white" ? "black" : "white";
            const counts = room.physics.getCounts();
            const myRemainingCoins = myColor === "white" ? counts.white : counts.black;
            const opponentRemainingCoins = myColor === "white" ? counts.black : counts.white;
            const isQueenOnBoard = counts.queen > 0;
            const hitStrikerFoul = events.some((e) => e.type === "STRIKER_FOUL");
            const hitQueen = events.some((e) => e.coinType === "queen");
            const hitMyCoin = events.some((e) => e.coinType === myColor);
            const hitOpponentCoin = events.some((e) => e.coinType === opponentColor);
            let nextTurn = currentTurnId;
            let shouldSwitchTurn = true;
            let message = "";
            if (hitStrikerFoul) {
                if (myRemainingCoins < 9)
                    room.physics.respawnCoin(myColor);
                events
                    .filter((e) => e.coinType === myColor)
                    .forEach(() => room.physics.respawnCoin(myColor));
                if (hitQueen)
                    room.physics.respawnCoin("queen");
                shouldSwitchTurn = true;
                message = "FOUL! Striker pocketed.";
            }
            else if (myRemainingCoins === 0 && isQueenOnBoard) {
                events
                    .filter((e) => e.coinType === myColor)
                    .forEach(() => room.physics.respawnCoin(myColor));
                if (hitQueen)
                    room.physics.respawnCoin("queen");
                shouldSwitchTurn = true;
                message = "FOUL: Cannot finish without Queen!";
            }
            else if (room.gameState.pendingQueenPlayerId === currentTurnId) {
                if (hitMyCoin) {
                    room.gameState.pendingQueenPlayerId = null;
                    shouldSwitchTurn = false;
                    message = "Queen Secured!";
                }
                else {
                    room.physics.respawnCoin("queen");
                    room.gameState.pendingQueenPlayerId = null;
                    shouldSwitchTurn = true;
                    message = "Failed to cover Queen!";
                }
            }
            else if (hitQueen) {
                if (hitMyCoin) {
                    shouldSwitchTurn = false;
                    message = "Queen Secured!";
                }
                else {
                    room.gameState.pendingQueenPlayerId = currentTurnId;
                    shouldSwitchTurn = false;
                    message = "Cover the Queen!";
                }
            }
            else if (hitOpponentCoin) {
                if (opponentRemainingCoins === 0 && isQueenOnBoard) {
                    room.physics.respawnCoin(opponentColor);
                    shouldSwitchTurn = true;
                    message = "Foul! Hit opponent's last coin (Queen Active).";
                }
                else if (hitMyCoin) {
                    shouldSwitchTurn = false;
                    message = "Pocketed both coins.";
                }
                else {
                    shouldSwitchTurn = true;
                    message = "Oops! Pocketed opponent's coin.";
                }
            }
            else {
                shouldSwitchTurn = !hitMyCoin;
            }
            const finalCounts = room.physics.getCounts();
            if (finalCounts.white === 0 && finalCounts.queen === 0) {
                io.to(roomId).emit("game_over", {
                    winner: room.players.find((p) => p.color === "white")?.name,
                });
                return;
            }
            if (finalCounts.black === 0 && finalCounts.queen === 0) {
                io.to(roomId).emit("game_over", {
                    winner: room.players.find((p) => p.color === "black")?.name,
                });
                return;
            }
            if (shouldSwitchTurn) {
                nextTurn =
                    currentTurnId === room.players[0].socketId
                        ? room.players[1].socketId
                        : room.players[0].socketId;
            }
            room.gameState.turn = nextTurn;
            io.to(roomId).emit("update_physics", room.physics.getSnapshot());
            io.to(roomId).emit("turn_switch", {
                currentTurn: nextTurn,
                pendingQueen: room.gameState.pendingQueenPlayerId,
                message: message,
            });
        };
        const physicsEngine = new GamePhysics(onPhysicsUpdate, onTurnEnd);
        const initialSnapshot = physicsEngine.getSnapshot();
        const gameState = {
            status: "playing",
            turn: p1.socketId,
            coins: initialSnapshot.coins,
            striker: initialSnapshot.striker,
            pendingQueenPlayerId: null,
        };
        const room = {
            roomId,
            players: [p1, p2],
            gameState: gameState,
            physics: physicsEngine,
        };
        this.activeRooms.set(roomId, room);
        const s1 = io.sockets.sockets.get(p1.socketId);
        const s2 = io.sockets.sockets.get(p2.socketId);
        if (s1 && s2) {
            s1.join(roomId);
            s2.join(roomId);
            io.to(roomId).emit("game_start", {
                roomId,
                players: { p1, p2 },
                gameState,
            });
        }
    }
    handleDisconnect(socketId) {
        const index = this.waitingQueue.findIndex((p) => p.socketId === socketId);
        if (index !== -1)
            this.waitingQueue.splice(index, 1);
    }
    handleShot(roomId, force) {
        const room = this.activeRooms.get(roomId);
        if (room && room.physics)
            room.physics.shoot(force.x, force.y);
    }
    handleStrikerMove(roomId, x, io) {
        const room = this.activeRooms.get(roomId);
        if (room && room.physics) {
            room.physics.setStrikerPosition(x);
            io.to(roomId).emit("striker_moved", { x });
        }
    }
}
export const matchMakingService = new MatchMakingService();
