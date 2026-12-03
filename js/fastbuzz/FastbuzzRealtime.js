// js/fastbuzz/FastbuzzRealtime.js
(function () {
    class FastbuzzRealtimeClient {
        constructor({ onMessage, onStatus }) {
            this.onMessage = onMessage || (() => {});
            this.onStatus = onStatus || (() => {});
            this.ws = null;
            this.urlParams = null;
            this.manualClose = false;
            this.reconnectAttempt = 0;
            this.reconnectTimer = null;
            this.heartbeatTimer = null;
            this.pongTimeout = null;
            this.clockOffsetMs = 0;
        }

        buildWsUrl(params) {
            const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
            const qs = new URLSearchParams(params).toString();
            return `${proto}//${window.location.host}/api/fastbuzz/ws?${qs}`;
        }

        connect(params) {
            this.urlParams = { ...params };
            this.manualClose = false;
            this.reconnectAttempt = 0;
            this._openSocket();
        }

        updateReconnectParams(patch) {
            if (this.urlParams) {
                this.urlParams = { ...this.urlParams, ...patch };
            }
        }

        _openSocket() {
            this._clearTimers();
            if (this.ws) {
                try {
                    this.ws.onopen = null;
                    this.ws.onmessage = null;
                    this.ws.onclose = null;
                    this.ws.onerror = null;
                    this.ws.close();
                } catch {}
            }

            this.onStatus(this.reconnectAttempt > 0 ? "reconnecting" : "connecting");
            const url = this.buildWsUrl(this.urlParams);
            const ws = new WebSocket(url);
            this.ws = ws;

            ws.onopen = () => {
                if (this.ws !== ws) return;
                this.reconnectAttempt = 0;
                this.onStatus("connected");
                this._startHeartbeat();
            };

            ws.onmessage = (event) => {
                if (this.ws !== ws) return;
                if (event.data === "pong") {
                    if (this.pongTimeout) {
                        clearTimeout(this.pongTimeout);
                        this.pongTimeout = null;
                    }
                    return;
                }
                let msg = null;
                try {
                    msg = JSON.parse(event.data);
                } catch {
                    return;
                }
                if (msg && typeof msg.serverNow === "number") {
                    this.clockOffsetMs = msg.serverNow - Date.now();
                }
                this.onMessage(msg);
            };

            ws.onclose = (event) => {
                if (this.ws !== ws) return;
                this._clearTimers();
                // 4001 = kicked, 4002 = session ended
                if (this.manualClose || event.code === 4001 || event.code === 4002) {
                    this.onStatus("closed", event);
                    return;
                }
                this._scheduleReconnect();
            };

            ws.onerror = () => {
                // Close handler triggers reconnect
            };
        }

        _startHeartbeat() {
            this.heartbeatTimer = setInterval(() => {
                if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
                try {
                    this.ws.send("ping");
                    this.pongTimeout = setTimeout(() => {
                        if (this.ws) {
                            try { this.ws.close(); } catch {}
                        }
                    }, 6000);
                } catch {}
            }, 15000);
        }

        _scheduleReconnect() {
            if (this.manualClose || this.reconnectAttempt >= 15) {
                this.onStatus("offline");
                return;
            }
            const delays = [500, 1000, 2000, 3000, 4000];
            const delay = delays[Math.min(this.reconnectAttempt, delays.length - 1)];
            this.reconnectAttempt++;
            this.onStatus("reconnecting", { attempt: this.reconnectAttempt });
            this.reconnectTimer = setTimeout(() => {
                if (!this.manualClose) this._openSocket();
            }, delay);
        }

        _clearTimers() {
            if (this.reconnectTimer) {
                clearTimeout(this.reconnectTimer);
                this.reconnectTimer = null;
            }
            if (this.heartbeatTimer) {
                clearInterval(this.heartbeatTimer);
                this.heartbeatTimer = null;
            }
            if (this.pongTimeout) {
                clearTimeout(this.pongTimeout);
                this.pongTimeout = null;
            }
        }

        send(payload) {
            if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
            try {
                this.ws.send(JSON.stringify(payload));
                return true;
            } catch {
                return false;
            }
        }

        getEstimatedServerNow() {
            return Date.now() + this.clockOffsetMs;
        }

        disconnect() {
            this.manualClose = true;
            this._clearTimers();
            if (this.ws) {
                try {
                    this.ws.onclose = null;
                    this.ws.close(1000, "Client disconnect");
                } catch {}
                this.ws = null;
            }
            this.onStatus("closed");
        }
    }

    window.FastbuzzRealtimeClient = FastbuzzRealtimeClient;
})();
