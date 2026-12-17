const sharp = require("sharp");

async function fetchTgFile(token, fileId) {
  const infoRes = await fetch(
    `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`
  );
  const info = await infoRes.json();
  if (!info.ok || !info.result || !info.result.file_path) {
    throw new Error("Telegram getFile error: " + (info.description || "no file_path"));
  }
  const fileUrl = `https://api.telegram.org/file/bot${token}/${info.result.file_path}`;
  const fileRes = await fetch(fileUrl);
  if (!fileRes.ok) throw new Error("Telegram download HTTP " + fileRes.status);
  return Buffer.from(await fileRes.arrayBuffer());
}

module.exports = async (req, res) => {
  try {
    if (req.query.ping) {
      res.status(200).send("OK img converter");
      return;
    }

    const token = process.env.BOT_TOKEN || req.query.token;
    const fileId = req.query.file_id;
    if (!token || !fileId) {
      res.status(400).send("Missing token or file_id");
      return;
    }

    const w = Math.max(64, Math.min(480, parseInt(req.query.w || "240", 10) || 240));
    const h = Math.max(64, Math.min(480, parseInt(req.query.h || "320", 10) || 320));
    const fit = req.query.fit === "contain" ? "contain" : "cover"; // contain — стикеры, cover — фото
    const vivid = req.query.vivid !== "0";
    const q = Math.max(50, Math.min(95, parseInt(req.query.q || "86", 10) || 86));

    const inputBuf = await fetchTgFile(token, fileId);

    let pipeline = sharp(inputBuf, { animated: false })
      .rotate() // авто-поворот по EXIF телефона
      .resize(w, h, {
        fit,
        position: "centre",
        background: "#080810" // совпадает с C_BG (0x0842) на экране
      })
      .flatten({ background: "#080810" }); // убирает прозрачность у WebP/PNG стикеров

    if (vivid) {
      pipeline = pipeline.modulate({ saturation: 1.25, brightness: 1.04 });
    }

    const outBuf = await pipeline
      .jpeg({
        quality: q,
        progressive: false, // строго Baseline JPEG для TJpg_Decoder
        chromaSubsampling: "4:2:0",
        mozjpeg: false
      })
      .toBuffer();

    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Content-Length", outBuf.length);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(outBuf);
  } catch (err) {
    res.status(500).send("ERR: " + (err && err.message ? err.message : String(err)));
  }
};
