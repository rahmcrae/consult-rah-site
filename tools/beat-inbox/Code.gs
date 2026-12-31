/**
 * Beat Lab inbox: a Google Apps Script web app that saves clips sent from
 * consult-rah.com/drum-machine.html into one Google Drive folder.
 *
 * Runs under Rah's own Google account, so visitors never sign in.
 * Setup steps: tools/beat-inbox/SETUP.md.
 *
 * Script properties (Project Settings > Script properties):
 *   FOLDER_ID  the ID of the Drive folder that receives clips (required)
 */

var MAX_BYTES = 8 * 1024 * 1024;      // matches MAX_BYTES in lab/studio/studio.js
var MAX_PER_HOUR = 30;                // all visitors together
var MAX_PER_CLIENT_PER_HOUR = 3;      // per browser (a random id the page stores)
var ALLOWED_TYPES = { 'video/webm': 'webm', 'video/mp4': 'mp4' };

function doPost(e) {
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var cache = CacheService.getScriptCache();
    var check = validate_(payload, cache);
    if (!check.ok) return json_({ ok: false, error: check.error });

    var bytes = check.bytes;
    var folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
    var stamp = Utilities.formatDate(new Date(), 'America/New_York', 'yyyyMMdd-HHmmss');
    var name = 'beat-' + stamp + '-' + Utilities.getUuid().slice(0, 6) + '.' + check.ext;
    var file = folder.createFile(Utilities.newBlob(bytes, check.type, name));
    file.setDescription('Sent from Beat Lab with consent to feature after review. Not reviewed yet.');

    countUpload_(cache, payload.client);
    return json_({ ok: true });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: 'server' });
  }
}

/** A friendly answer when someone opens the web app address in a browser. */
function doGet() {
  return json_({ ok: true, service: 'Beat Lab inbox' });
}

/**
 * Light spam checks. Returns { ok: true, bytes, type, ext } or { ok: false, error }.
 * The honeypot field ("website") is hidden from people, so only bots fill it in.
 */
function validate_(payload, cache) {
  if (!payload || typeof payload !== 'object') return { ok: false, error: 'bad request' };
  if (payload.website) return { ok: false, error: 'rejected' };
  if (payload.consent !== true) return { ok: false, error: 'consent required' };
  var type = String(payload.type || '').split(';')[0];
  var ext = ALLOWED_TYPES[type];
  if (!ext) return { ok: false, error: 'unsupported type' };
  if (typeof payload.clip !== 'string' || !payload.clip) return { ok: false, error: 'no clip' };
  if (payload.clip.length > Math.ceil(MAX_BYTES / 3) * 4) return { ok: false, error: 'too large' };

  var client = String(payload.client || 'anon').replace(/[^a-z0-9]/gi, '').slice(0, 16) || 'anon';
  if (Number(cache.get('uploads:all') || 0) >= MAX_PER_HOUR) return { ok: false, error: 'busy' };
  if (Number(cache.get('uploads:' + client) || 0) >= MAX_PER_CLIENT_PER_HOUR) return { ok: false, error: 'slow down' };

  var bytes;
  try { bytes = Utilities.base64Decode(payload.clip); } catch (err) { return { ok: false, error: 'bad clip' }; }
  if (!bytes.length || bytes.length > MAX_BYTES) return { ok: false, error: 'too large' };
  if (!looksLikeVideo_(bytes, ext)) return { ok: false, error: 'not a video' };
  return { ok: true, bytes: bytes, type: type, ext: ext };
}

/** WebM files start with the EBML marker; MP4 files carry "ftyp" at byte 4. */
function looksLikeVideo_(bytes, ext) {
  var b = function (i) { return (bytes[i] + 256) % 256; };
  if (ext === 'webm') return b(0) === 0x1a && b(1) === 0x45 && b(2) === 0xdf && b(3) === 0xa3;
  return b(4) === 0x66 && b(5) === 0x74 && b(6) === 0x79 && b(7) === 0x70;
}

function countUpload_(cache, client) {
  var id = String(client || 'anon').replace(/[^a-z0-9]/gi, '').slice(0, 16) || 'anon';
  ['uploads:all', 'uploads:' + id].forEach(function (key) {
    cache.put(key, String(Number(cache.get(key) || 0) + 1), 3600);
  });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
