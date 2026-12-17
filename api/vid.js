const fs = require("fs/promises");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");
const ffmpegPath = require("ffmpeg-static");

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath, args, { maxBuffer: 1024 * 1024 * 4 }, (err, _stdout, stderr) => {
      if (err) reject(new Error(stderr || err.message));
      else resolve();
    });
  });
}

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
  return {
    buf: Buffer.from(await fileRes.arrayBuffer()),
    ext: path.extname(info.result.file_path) || ".mp4"
  };
}

module.exports = async (req, res) => {
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let inPath = null;
  let outPath = null;

  try {
    if (req.query.ping) {
      res.status(200).send("OK vid converter");
      return;
    }

    const token = process.env.BOT_TOKEN || req.query.token;
    const fileId = req.query.file_id;
    if (!token || !fileId) {
      res.status(400).send("Missing token or file_id");
      return;
    }

    const w = Math.max(80, Math.min(240, parseInt(req.query.w || "160", 10) || 160));
    const h = Math.max(80, Math.min(320, parseInt(req.query.h || "214", 10) || 214));
    const fps = Math.max(4, Math.min(15, parseInt(req.query.fps || "10", 10) || 10));
    const dur = Math.max(1, Math.min(10, parseInt(req.query.dur || "6", 10) || 6));
    const fit = req.query.fit === "contain" ? "contain" : "cover";
    const q = Math.max(5, Math.min(20, parseInt(req.query.q || "9", 10) || 9));

    const { buf, ext } = await fetchTgFile(token, fileId);
    inPath = path.join(os.tmpdir(), `in_${id}${ext}`);
    outPath = path.join(os.tmpdir(), `out_${id}.mjpeg`);
    await fs.writeFile(inPath, buf);

    const scaleFilter =
      fit === "contain"
        ? `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=#080810`
        : `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`;

    const vf = `fps=${fps},${scaleFilter},eq=saturation=1.2,format=yuvj420p`;

    await runFfmpeg([
      "-y",
      "-i", inPath,
      "-t", String(dur),
      "-an",
      "-vf", vf,
      "-c:v", "mjpeg",
      "-q:v", String(q),
      "-f", "mjpeg",
      outPath
    ]);

    const outBuf = await fs.readFile(outPath);
    if (outBuf.length > 4400000) {
      res.status(413).send("MJPEG too big for Vercel limit, reduce dur/fps/size");
      return;
    }

    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", outBuf.length);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(outBuf);
  } catch (err) {
    res.status(500).send("ERR: " + (err && err.message ? err.message : String(err)));
  } finally {
    if (inPath) fs.unlink(inPath).catch(() => {});
    if (outPath) fs.unlink(outPath).catch(() => {});
  }
};
