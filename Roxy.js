require("dotenv").config();
const express = require("express");
const axios = require("axios");
const NodeCache = require("node-cache");
const sharp = require("sharp");
const rateLimit = require("express-rate-limit");
const { URL } = require("url");

const app = express();
const cache = new NodeCache({ stdTTL: parseInt(process.env.CACHE_TTL || "3600") });
const PORT = process.env.PORT || 3000;
const MAX_BYTES = parseInt(process.env.MAX_BYTES || (2 * 1024 * 1024));

const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_WINDOW_MS || "60000"),
  max: parseInt(process.env.RATE_MAX || "60"),
  standardHeaders: true,
  legacyHeaders: false,
});
app.use(limiter);

app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  next();
});

app.get("/fetch", async (req, res) => {
  try {
    const imageUrl = req.query.url;
    if (!imageUrl) return res.status(400).send("missing url param");

    let parsed;
    try {
      parsed = new URL(imageUrl);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("invalid protocol");
    } catch (err) {
      return res.status(400).send("invalid url");
    }

    const width = req.query.w ? parseInt(req.query.w) : null;
    const height = req.query.h ? parseInt(req.query.h) : null;
    const fmt = (req.query.fmt || "").toLowerCase();
    const useDataUri = req.query.datauri === "1";

    const cacheKey = `u:${imageUrl}|w:${width||""}|h:${height||""}|f:${fmt||""}`;

    const cached = cache.get(cacheKey);
    if (cached) {
      if (useDataUri) return res.send(`data:${cached.mime};base64,${cached.b64}`);
      res.setHeader("Content-Type", "text/plain");
      return res.send(cached.b64);
    }

    const response = await axios.get(imageUrl, {
      responseType: "arraybuffer",
      timeout: 15000,
      maxContentLength: MAX_BYTES,
      validateStatus: status => status >= 200 && status < 400,
    });

    const origMime = response.headers["content-type"] || "image/png";
    let buffer = Buffer.from(response.data, "binary");

    if (buffer.length > MAX_BYTES) return res.status(413).send("image too large");

    let transformer = sharp(buffer).rotate();
    if (width || height) transformer = transformer.resize(width || null, height || null, { fit: "inside" });
    switch (fmt) {
      case "webp": transformer = transformer.webp({ quality: 75 }); break;
      case "png": transformer = transformer.png({ compressionLevel: 8 }); break;
      case "jpg": case "jpeg": transformer = transformer.jpeg({ quality: 75 }); break;
      default: break;
    }

    const outBuffer = await transformer.toBuffer();
    const outMime = fmt ? (fmt === "webp" ? "image/webp" : (fmt === "png" ? "image/png" : "image/jpeg")) : origMime;
    const b64 = outBuffer.toString("base64");

    cache.set(cacheKey, { b64, mime: outMime });

    if (useDataUri) return res.send(`data:${outMime};base64,${b64}`);

    res.setHeader("Content-Type", "text/plain");
    return res.send(b64);

  } catch (err) {
    console.error("fetch error:", err.message || err);
    return res.status(500).send("error fetching image");
  }
});

app.get("/", (req, res) => {
  res.send("Proxy funcionando. Usa /fetch?url=<URL_IMAGEN>&datauri=1");
});

app.listen(PORT, () => console.log(`Proxy escuchando en puerto ${PORT}`));