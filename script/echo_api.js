/**
 * @module echo_api
 * @description Web2 Oracle echo server for ZK-TLS attestation.
 * Watchtowers send metrics here, the server echoes them back over HTTPS,
 * allowing Reclaim Protocol to create a ZK-TLS proof of the data.
 */
const express = require('express');
const cors = require('cors');
const app = express();
app.use(cors());

app.get('/api/echo', (req, res) => {
    const { relay, load, cost, success, latency } = req.query;
    res.json({
        relayId: relay || "RC_Unknown",
        load: parseInt(load) || 0,
        cost: parseInt(cost) || 10,
        successRate: parseInt(success) || 10000,
        latency: parseInt(latency) || 50
    });
});

const PORT = 3001;
app.listen(PORT, () => {
    console.log(`🔊 Echo Oracle running on port ${PORT}`);
    console.log(`   For ZK-TLS: run 'ngrok http ${PORT}' and update NGROK_URL in .env`);
});
