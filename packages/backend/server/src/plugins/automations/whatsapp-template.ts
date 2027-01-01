/**
 * WhatsApp for Mac, as an automation for a wf device: what the WhatsApp
 * virtual view runs to list the chats, to show one chat's messages, and to
 * page through the chats that sync to notes.
 * READ_WHATSAPP_PY reads WhatsApp's own ChatStorage.sqlite read-only and
 * seals its result for the app that asked: it gzips the JSON, encrypts it
 * with a fresh AES-256-CBC key, and wraps that key with the app's
 * RSA-OAEP (SHA-256) public key, using the Mac's /usr/bin/openssl. A run's
 * output and log are kept on the server, so the messages never go there in
 * the clear; the app opens them with WebCrypto (virtual-views/whatsapp.ts).
 *
 * Tested by running it under node against a fake sh, and the reader itself
 * on a made-up database (__tests__/whatsapp-template.spec.ts). Keep the code
 * free of template literals and backticks: it is embedded in String.raw.
 */

/** The reader the automation writes to the device and runs with the Mac's Python. */
export const READ_WHATSAPP_PY = String.raw`"""Read WhatsApp for Mac's chats and messages, read-only, as JSON.

  read_whatsapp.py [--key PEM] chats [--limit N]
  read_whatsapp.py [--key PEM] messages CHAT_JID [--limit N]
  WA_CHATS='[{"jid": ..., "after": CURSOR}]' read_whatsapp.py [--key PEM] sync [--limit N]

Prints one JSON line; with --key, sealed for the holder of that public key
(see seal). The database is WhatsApp's own ChatStorage.sqlite,
opened read-only: nothing is written to it. Reading another app's data
needs Full Disk Access for the program running this.
"""
import argparse
import base64
import gzip
import json
import os
import sqlite3
import subprocess
import sys
import time
from urllib.parse import quote

DB = os.path.expanduser(
    "~/Library/Group Containers/group.net.whatsapp.WhatsApp.shared/ChatStorage.sqlite"
)
# Core Data dates count seconds from 2001-01-01; this is that day in Unix time.
EPOCH_2001 = 978307200
# What a message without text is, by its type.
KINDS = {
    1: "Photo",
    2: "Video",
    3: "Voice message",
    4: "Contact",
    5: "Location",
    8: "Document",
    11: "GIF",
    14: "Deleted message",
    15: "Sticker",
}
# Group events and calls: shown as such, not as someone's words.
SYSTEM_TYPES = {6, 10}
SKIPPED_JIDS = {"status@broadcast"}
DELETED = 14
# The device keeps the last 100,000 characters a command prints; a longer
# answer would lose its start. A page that seals to more than this is halved.
MAX_SEALED = 90000


def fail(message):
    print(json.dumps({"error": message}))
    sys.exit(1)


def connect(db):
    if not os.path.exists(db):
        fail("WhatsApp is not set up on this Mac (no " + db + "): install it and link it to the phone")
    try:
        con = sqlite3.connect("file:" + quote(db) + "?mode=ro", uri=True)
        con.execute("select 1 from ZWAMESSAGE limit 1")
    except sqlite3.OperationalError as err:
        fail(
            "cannot read WhatsApp's database (" + str(err) + "): turn on Full Disk Access "
            "for the program running this automation, in System Settings > Privacy & Security"
        )
    return con


def ms(date):
    return None if date is None else int(round((date + EPOCH_2001) * 1000))


def number(jid):
    return (jid or "").split("@")[0]


class Names:
    """Who a group member is: their contact name, else their WhatsApp name, else their number."""

    def __init__(self, con):
        self.members = {
            pk: (contact or first, jid)
            for pk, contact, first, jid in con.execute(
                "select Z_PK, ZCONTACTNAME, ZFIRSTNAME, ZMEMBERJID from ZWAGROUPMEMBER"
            )
        }
        self.push = dict(con.execute("select ZJID, ZPUSHNAME from ZWAPROFILEPUSHNAME"))

    def member(self, pk):
        if pk is None or pk not in self.members:
            return None
        name, jid = self.members[pk]
        return name or self.push.get(jid) or number(jid) or None


def body(text, kind):
    if text:
        return text
    if kind in SYSTEM_TYPES:
        return None
    return KINDS.get(kind, "Message")


def chats(con, limit):
    names = Names(con)
    rows = con.execute(
        "select s.ZCONTACTJID, s.ZPARTNERNAME, s.ZSESSIONTYPE, s.ZLASTMESSAGEDATE,"
        " s.ZUNREADCOUNT, s.ZARCHIVED, s.ZLASTMESSAGETEXT,"
        " m.ZTEXT, m.ZMESSAGETYPE, m.ZISFROMME, m.ZGROUPMEMBER,"
        " (select max(n.ZMESSAGEDATE) from ZWAMESSAGE n where n.ZCHATSESSION = s.Z_PK)"
        # The newest message someone wrote or sent (not a group event or a call).
        " from ZWACHATSESSION s left join ZWAMESSAGE m on m.Z_PK = ("
        "   select n.Z_PK from ZWAMESSAGE n where n.ZCHATSESSION = s.Z_PK"
        "   and (n.ZTEXT is not null or n.ZMESSAGETYPE not in (6, 10))"
        "   order by n.ZMESSAGEDATE desc limit 1)"
        " where coalesce(s.ZREMOVED, 0) = 0 and s.ZCONTACTJID is not null",
    )
    now = time.time() - EPOCH_2001
    out = []
    for jid, name, session, date, unread, archived, last_text, text, kind, from_me, member, newest in rows:
        if jid in SKIPPED_JIDS:
            continue
        # Some chats carry a placeholder date far ahead: their newest message tells the time.
        if date is None or date > now + 86400:
            date = newest
        if kind is None and not last_text and newest is None:
            continue  # a contact with no messages: nothing to show
        group = session == 1
        last = body(text, kind) if kind is not None else last_text
        sender = "You" if from_me else (names.member(member) if group else None)
        out.append(
            {
                "jid": jid,
                "name": name or number(jid),
                "group": group,
                "at": ms(date),
                "unread": unread or 0,
                "archived": bool(archived),
                "last": last,
                "from": sender,
            }
        )
    out.sort(key=lambda c: c["at"] or 0, reverse=True)
    return {"chats": out[:limit]}


def messages(con, jid, limit):
    names = Names(con)
    chat = con.execute(
        "select Z_PK, ZPARTNERNAME, ZSESSIONTYPE from ZWACHATSESSION where ZCONTACTJID = ?",
        (jid,),
    ).fetchone()
    if not chat:
        fail("no chat " + jid + " in WhatsApp on this Mac")
    pk, name, session = chat
    group = session == 1
    rows = con.execute(
        "select Z_PK, ZMESSAGEDATE, ZISFROMME, ZGROUPMEMBER, ZTEXT, ZMESSAGETYPE"
        " from ZWAMESSAGE where ZCHATSESSION = ? order by ZMESSAGEDATE desc limit ?",
        (pk, limit),
    ).fetchall()
    out = []
    for mid, date, from_me, member, text, kind in reversed(rows):
        system = kind in SYSTEM_TYPES and not text
        out.append(
            {
                "id": mid,
                "at": ms(date),
                "fromMe": bool(from_me),
                "from": "You" if from_me else (names.member(member) if group else (name or number(jid))),
                "text": body(text, kind) if not system else "Group event",
                "system": system,
            }
        )
    return {"jid": jid, "name": name or number(jid), "group": group, "messages": out}


def store_id(con):
    """Which database this is: WhatsApp makes a new one, numbered from 1 again, when it is set up anew."""
    try:
        row = con.execute("select Z_UUID from Z_METADATA limit 1").fetchone()
    except sqlite3.OperationalError:
        row = None
    return (row and row[0]) or "db"


def sync(con, wanted, limit):
    """What each chat has gained since its cursor, at most limit rows in all.

    A cursor is "<database>:<row number>". Rows are numbered as they arrive on
    the Mac, so old messages the phone sends over later are found too, which a
    cursor on the date would miss. One from another database starts over."""
    names = Names(con)
    store = store_id(con)
    left = limit
    out = []
    for want in wanted:
        jid = want["jid"]
        chat = con.execute(
            "select Z_PK, ZPARTNERNAME, ZSESSIONTYPE from ZWACHATSESSION where ZCONTACTJID = ?",
            (jid,),
        ).fetchone()
        if not chat:
            out.append({"jid": jid, "missing": True})
            continue
        pk, name, session = chat
        name = name or number(jid)
        group = session == 1
        known, _, row = (want.get("after") or "").rpartition(":")
        last = int(row) if known == store else 0
        rows = con.execute(
            "select m.Z_PK, m.ZSTANZAID, m.ZMESSAGEDATE, m.ZISFROMME, m.ZGROUPMEMBER, m.ZTEXT,"
            " m.ZMESSAGETYPE, i.ZTITLE"
            " from ZWAMESSAGE m left join ZWAMEDIAITEM i on i.Z_PK = m.ZMEDIAITEM"
            " where m.ZCHATSESSION = ? and m.Z_PK > ? order by m.Z_PK limit ?",
            (pk, last, left + 1),
        ).fetchall()
        more = len(rows) > left
        rows = rows[:left]
        left -= len(rows)
        found = []
        for mid, stanza, date, from_me, member, text, kind, title in rows:
            last = mid
            # Group events and calls are nobody's words: they stay out of notes.
            if kind in SYSTEM_TYPES or date is None:
                continue
            media = not text and kind in KINDS and kind != DELETED
            found.append(
                {
                    "id": stanza or str(mid),
                    "at": ms(date),
                    "fromMe": bool(from_me),
                    "from": "You" if from_me else ((names.member(member) if group else name) or "Unknown"),
                    "text": KINDS[DELETED] if kind == DELETED else body(text, kind),
                    "media": media,
                    "caption": title if media and kind in (1, 2, 11) else None,
                }
            )
        # A delete changes a row that was read before, so the cursor passes it by.
        deleted = [
            stanza
            for (stanza,) in con.execute(
                "select ZSTANZAID from ZWAMESSAGE where ZCHATSESSION = ? and ZMESSAGETYPE = ?"
                " and Z_PK <= ? and ZSTANZAID is not null order by ZMESSAGEDATE desc limit 500",
                (pk, DELETED, last),
            )
        ]
        out.append(
            {
                "jid": jid,
                "name": name,
                "messages": found,
                "deleted": deleted,
                "cursor": store + ":" + str(last),
                "more": more,
            }
        )
    return {"chats": out}


def sync_page(con, wanted, limit):
    while True:
        result = sync(con, wanted, limit)
        packed = len(gzip.compress(json.dumps(result, ensure_ascii=False).encode("utf-8")))
        if packed * 4 // 3 + 1000 <= MAX_SEALED or limit == 1:
            return result
        limit = max(1, limit // 2)


def seal(text, key_path):
    """Encrypt for the app that asked: gzip, AES-256-CBC with a fresh key, and
    that key wrapped with the app's RSA-OAEP (SHA-256) public key. Only that
    app can read it; the server and the run's log see ciphertext."""
    key = os.urandom(32)
    iv = os.urandom(16)
    data = gzip.compress(text.encode("utf-8"))

    def openssl(args, given):
        done = subprocess.run(["/usr/bin/openssl"] + args, input=given, capture_output=True)
        if done.returncode != 0:
            fail("openssl failed: " + done.stderr.decode("utf-8", "replace").strip()[:200])
        return done.stdout

    wrapped = openssl(
        ["pkeyutl", "-encrypt", "-pubin", "-inkey", key_path,
         "-pkeyopt", "rsa_padding_mode:oaep", "-pkeyopt", "rsa_oaep_md:sha256"],
        key,
    )
    body = openssl(["enc", "-aes-256-cbc", "-K", key.hex(), "-iv", iv.hex()], data)
    b64 = lambda b: base64.b64encode(b).decode("ascii")
    return {"sealed": {"key": b64(wrapped), "iv": b64(iv), "data": b64(body)}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--key", help="the app's public key (PEM): seal the result for it")
    ap.add_argument("--db", default=DB, help="another copy of the database (tests)")
    sub = ap.add_subparsers(dest="mode", required=True)
    c = sub.add_parser("chats")
    c.add_argument("--limit", type=int, default=1000)
    m = sub.add_parser("messages")
    m.add_argument("jid")
    m.add_argument("--limit", type=int, default=100)
    s = sub.add_parser("sync")
    s.add_argument("--limit", type=int, default=1000)
    args = ap.parse_args()
    con = connect(args.db)
    if args.mode == "chats":
        result = chats(con, max(1, min(args.limit, 5000)))
    elif args.mode == "sync":
        wanted = json.loads(os.environ.get("WA_CHATS") or "[]")
        result = sync_page(con, wanted, max(1, min(args.limit, 2000)))
    else:
        result = messages(con, args.jid, max(1, min(args.limit, 1000)))
    text = json.dumps(result, ensure_ascii=False)
    print(json.dumps(seal(text, args.key)) if args.key else text)


if __name__ == "__main__":
    main()
`;

const WHATSAPP_CODE = String.raw`// Reads WhatsApp for Mac on this device for the WhatsApp virtual view: its
// chats (name, last message, time), one chat's recent messages, or what the
// chats that sync to notes have gained since each one's cursor. WhatsApp's
// database is opened read-only. The result is sealed for the app that asked
// (input.publicKey): the server and this run's log only see ciphertext.
// Input: { mode: 'chats' | 'messages' | 'sync', jid, limit, publicKey,
// chats: [{ jid, after }] (sync) }.
const READ_WHATSAPP_PY = __READ_WHATSAPP_PY__;
const request = input && typeof input === 'object' ? input : {};
const mode = request.mode === 'messages' || request.mode === 'sync' ? request.mode : 'chats';
const publicKey = typeof request.publicKey === 'string' ? request.publicKey : '';
if (!/^-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----\s*$/.test(publicKey)) {
  // Never hand messages back in the clear: they would be kept with the run.
  throw new Error('no public key to seal the messages for: open the WhatsApp view in NotesGraph to read them');
}
const limit = Math.max(1, Math.min(Number(request.limit) || (mode === 'messages' ? 100 : 1000), mode === 'chats' ? 5000 : 1000));
const jid = typeof request.jid === 'string' ? request.jid : '';
const isJid = (value) => typeof value === 'string' && /^[0-9A-Za-z.\-_:]+@[a-z.]+$/.test(value);
if (mode === 'messages' && !isJid(jid)) {
  throw new Error('no chat picked: messages need the chat (jid) to read');
}
const synced = mode === 'sync' && Array.isArray(request.chats) ? request.chats : [];
if (mode === 'sync' && (synced.length === 0 || !synced.every(c => c && isJid(c.jid) && (!c.after || /^[0-9A-Za-z\-]+:[0-9]{1,15}$/.test(c.after))))) {
  throw new Error('no chat picked: a sync needs its chats, each with a jid and a cursor from an earlier sync or none');
}
const tmp = (await sh('mktemp -d')).output.trim();
try {
  await sh('printf \'%s\' "$READ_WHATSAPP_PY" > "' + tmp + '/read_whatsapp.py"', { env: { READ_WHATSAPP_PY } });
  await sh('printf \'%s\' "$WA_KEY" > "' + tmp + '/app.pem"', { env: { WA_KEY: publicKey } });
  // The chat goes in through the environment, not into the command.
  const args = (mode === 'messages' ? 'messages "$WA_JID"' : mode) + ' --limit ' + limit;
  const chats = JSON.stringify(synced.map(c => ({ jid: c.jid, after: c.after || '' })));
  const read = await sh(
    '/usr/bin/python3 -I "' + tmp + '/read_whatsapp.py" --key "' + tmp + '/app.pem" ' + args,
    { check: false, env: { WA_JID: jid, WA_CHATS: chats } }
  );
  const lines = read.output.trim().split('\n');
  let result = null;
  try { result = JSON.parse(lines[lines.length - 1]); } catch (e) { result = null; }
  if (result && result.error) throw new Error(result.error);
  if (read.code !== 0 || !result || !result.sealed) {
    throw new Error('the WhatsApp reader failed: ' + (lines.slice(-3).join(' ').slice(0, 300) || 'it printed nothing'));
  }
  return { mode, sealed: result.sealed };
} finally {
  await sh('rm -rf "' + tmp + '"', { check: false });
}
`;

export const WHATSAPP_TEMPLATE = WHATSAPP_CODE.replace(
  '__READ_WHATSAPP_PY__',
  () => JSON.stringify(READ_WHATSAPP_PY)
);

export const WHATSAPP_TEMPLATE_ID = 'whatsapp-chats';

export const WHATSAPP_TEMPLATES = [
  {
    id: WHATSAPP_TEMPLATE_ID,
    name: 'WhatsApp chats from this Mac',
    description:
      "What the WhatsApp virtual view runs: it reads WhatsApp for Mac's chats, one chat's recent messages, or the new messages of the chats you sync to notes, on this device, read-only, and seals them for the NotesGraph app that asked. Add a WhatsApp view from the sidebar's Virtual views (+) to set it up. Needs WhatsApp for Mac linked to the phone, and Full Disk Access for the program running wf on the Mac.",
    runtime: 'shell' as const,
    triggers: [{ type: 'manual' as const }],
    code: WHATSAPP_TEMPLATE,
    timeoutSeconds: 120,
  },
];
