import Matter from "matter-js";
const COIN_RADIUS = 12;
const STRIKER_RADIUS = 15;
const POCKET_RADIUS = 25;
const MAX_TURN_DURATION_MS = 10000;
export class GamePhysics {
    engine;
    world;
    coins = new Map();
    striker;
    onUpdate;
    onTurnEnd;
    simulationInterval = null;
    forceStopTimeout = null;
    isRunning = false;
    shotEvents = [];
    constructor(onUpdateCallback, onTurnEndCallback) {
        this.engine = Matter.Engine.create();
        this.world = this.engine.world;
        this.engine.gravity.y = 0;
        this.engine.enableSleeping = false;
        this.onUpdate = onUpdateCallback;
        this.onTurnEnd = onTurnEndCallback;
        this.setupBoard();
    }
    setupBoard() {
        const wallOptions = { isStatic: true, restitution: 1.0, friction: 0 };
        Matter.World.add(this.world, [
            Matter.Bodies.rectangle(250, -25, 500, 50, wallOptions),
            Matter.Bodies.rectangle(250, 525, 500, 50, wallOptions),
            Matter.Bodies.rectangle(525, 250, 50, 500, wallOptions),
            Matter.Bodies.rectangle(-25, 250, 50, 500, wallOptions),
        ]);
        this.striker = Matter.Bodies.circle(250, 400, STRIKER_RADIUS, {
            restitution: 0.5,
            friction: 0.1,
            frictionAir: 0.01,
            label: "striker",
        });
        Matter.World.add(this.world, this.striker);
        this.createCoinPattern();
    }
    createCoinPattern() {
        const startX = 250;
        const startY = 250;
        let id = 0;
        const coinPhysics = { restitution: 0.7, friction: 0.1, frictionAir: 0.015 };
        const addCoin = (x, y, type) => {
            const coin = Matter.Bodies.circle(x, y, COIN_RADIUS, {
                ...coinPhysics,
                label: `coin_${id}`,
            });
            coin.gameType = type;
            this.coins.set(id++, coin);
            Matter.World.add(this.world, coin);
        };
        addCoin(startX, startY, "queen");
        for (let i = 0; i < 6; i++) {
            const angle = i * 60 * (Math.PI / 180);
            addCoin(startX + Math.cos(angle) * 25, startY + Math.sin(angle) * 25, i % 2 === 0 ? "white" : "black");
        }
        for (let i = 0; i < 12; i++) {
            const angle = i * 30 * (Math.PI / 180);
            addCoin(startX + Math.cos(angle) * 49, startY + Math.sin(angle) * 49, i % 2 === 0 ? "white" : "black");
        }
    }
    getSnapshot() {
        return {
            striker: { x: this.striker.position.x, y: this.striker.position.y },
            coins: Array.from(this.coins.entries()).map(([id, body]) => ({
                id,
                x: body.position.x,
                y: body.position.y,
                type: body.gameType,
                isPocketed: false,
            })),
        };
    }
    shoot(forceX, forceY) {
        if (this.isRunning)
            return;
        this.isRunning = true;
        this.shotEvents = [];
        Matter.Body.applyForce(this.striker, this.striker.position, {
            x: forceX,
            y: forceY,
        });
        this.simulationInterval = setInterval(() => this.gameLoop(), 1000 / 60);
        this.forceStopTimeout = setTimeout(() => {
            console.log("Force stopping physics loop...");
            this.stopGameLoop();
        }, MAX_TURN_DURATION_MS);
    }
    gameLoop() {
        Matter.Engine.update(this.engine, 1000 / 60);
        this.checkPockets();
        this.onUpdate(this.getSnapshot());
        if (this.isEverythingStopped())
            this.stopGameLoop();
    }
    stopGameLoop() {
        if (!this.isRunning)
            return;
        this.isRunning = false;
        if (this.simulationInterval)
            clearInterval(this.simulationInterval);
        if (this.forceStopTimeout)
            clearTimeout(this.forceStopTimeout);
        Matter.Body.setPosition(this.striker, { x: 250, y: 400 });
        Matter.Body.setVelocity(this.striker, { x: 0, y: 0 });
        Matter.Body.setAngularVelocity(this.striker, 0);
        this.onUpdate(this.getSnapshot());
        console.log("Physics Ended. Events:", this.shotEvents.length);
        this.onTurnEnd(this.shotEvents);
    }
    checkPockets() {
        const pockets = [
            { x: 0, y: 0 },
            { x: 500, y: 0 },
            { x: 0, y: 500 },
            { x: 500, y: 500 },
        ];
        for (let [id, body] of this.coins) {
            for (let pocket of pockets) {
                if (Math.hypot(body.position.x - pocket.x, body.position.y - pocket.y) <
                    POCKET_RADIUS) {
                    Matter.World.remove(this.world, body);
                    this.coins.delete(id);
                    this.shotEvents.push({
                        type: "POCKETED",
                        coinId: id,
                        coinType: body.gameType,
                    });
                }
            }
        }
        for (let pocket of pockets) {
            const dist = Math.hypot(this.striker.position.x - pocket.x, this.striker.position.y - pocket.y);
            if (dist < POCKET_RADIUS) {
                this.shotEvents.push({ type: "STRIKER_FOUL" });
                Matter.Body.setPosition(this.striker, { x: 250, y: 400 });
                Matter.Body.setVelocity(this.striker, { x: 0, y: 0 });
            }
        }
    }
    isEverythingStopped() {
        if (this.striker.speed > 0.1 ||
            Math.abs(this.striker.angularVelocity) > 0.05)
            return false;
        for (let body of this.coins.values()) {
            if (body.speed > 0.1 || Math.abs(body.angularVelocity) > 0.05)
                return false;
        }
        return true;
    }
    respawnCoin(type) {
        const coinPhysics = { restitution: 0.7, friction: 0.1, frictionAir: 0.015 };
        const jitterX = (Math.random() - 0.5) * 5;
        const jitterY = (Math.random() - 0.5) * 5;
        const coin = Matter.Bodies.circle(250 + jitterX, 250 + jitterY, COIN_RADIUS, {
            ...coinPhysics,
            label: `respawned_${type}_${Date.now()}`,
        });
        coin.gameType = type;
        const newId = 1000 + Math.floor(Math.random() * 9999);
        this.coins.set(newId, coin);
        Matter.World.add(this.world, coin);
        console.log(`Respawned ${type} coin.`);
    }
    getCounts() {
        let white = 0, black = 0, queen = 0;
        for (let body of this.coins.values()) {
            const type = body.gameType;
            if (type === "white")
                white++;
            else if (type === "black")
                black++;
            else if (type === "queen")
                queen++;
        }
        return { white, black, queen };
    }
    setStrikerPosition(x) {
        if (this.isRunning)
            return;
        const clampedX = Math.max(45, Math.min(455, x));
        Matter.Body.setPosition(this.striker, { x: clampedX, y: 400 });
    }
}
