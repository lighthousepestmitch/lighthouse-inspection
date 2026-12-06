#!/usr/bin/env python3
"""List customers who wrote "remind me later" style replies and have had nothing since. Read-only.

Run after import_history.py. Anyone with a clear month or date goes into jobbook-data/later.json (private) by hand:
    {"made": "...", "rows": {"<clientId>": {"on": "YYYY-MM-DD", "said": "YYYY-MM-DD", "ch": "text|email", "q": "their words"}}}
No clear time, don't put a date on it: ask. People already in later.json are left out of this list.
"""
import collections, glob, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JB = os.path.join(ROOT, "jobbook-data")
SINCE = sys.argv[1] if len(sys.argv) > 1 else "2026-10-01"

MONTH = r"(?:jan(?:uary)?|feb(?:ruary)?|march|april|may|june|july|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
LATER = re.compile(
    r"remind (?:me|us)|touch base|check back|diarise|(?:contact|ring|call|text|message|email|try|ask) (?:me|us)(?: again| back)? (?:in|next|after|around|closer|towards|later)|"
    r"(?:be|get) (?:back )?in touch|(?:will|i'll|we'll|i’ll|we’ll) (?:get back to you|let you know|give you a (?:call|ring|buzz|yell|shout))|"
    r"next year|new year|after (?:christmas|xmas|chrissy|the holidays|easter)|(?:in|after|around|about|early|late|mid|next|till|until) " + MONTH + r"\b|"
    r"in (?:a|another|\d+|a couple of|a few|couple of|few|two|three|six) (?:weeks|months|month)|next month|in the (?:autumn|winter|spring|summer)|"
    r"not (?:just )?(?:yet|now|at the moment|this time|right now)|hold(?:ing)? off|leave it (?:for now|till|until|for)|down the track|"
    r"maybe (?:later|next)|(?:6|six|12|twelve) months? time|postpone|put it off|push it back", re.I)


def merged(pat):
    out = {}
    for f in glob.glob(os.path.join(JB, pat)):
        out.update(json.load(open(f)).get("rows") or {})
    return out


def optional(name):
    p = os.path.join(JB, name)
    return json.load(open(p)).get("rows", {}) if os.path.exists(p) else {}


def main():
    hist = {}
    for f in sorted(glob.glob(os.path.join(JB, "history_[0-9]*.json"))):
        for cid, es in json.load(open(f))["rows"].items():
            hist.setdefault(cid, []).extend(es)
    clients, jobs = merged("clients_*.json"), merged("jobs_*.json")
    have, stop, camp = optional("later.json"), optional("stoplist.json"), optional("campaign.json")

    last_job = collections.defaultdict(str)
    for pid, js in jobs.items():
        c = pid.split("::")[0]
        last_job[c] = max([last_job[c]] + [j.get("d") or "" for j in js])

    booked = collections.defaultdict(str)
    backups = sorted(glob.glob(os.path.expanduser("~/Backups/lpc-supabase/20*/jobs.json")))
    if backups:
        for j in json.load(open(backups[-1])):
            if j.get("status") != "cancelled":
                booked[j.get("client_id")] = max(booked[j.get("client_id")], j.get("job_date") or "")

    out = []
    for cid, es in hist.items():
        if cid not in clients or cid in have or cid in stop or (camp.get(cid) or {}).get("x"):
            continue
        hits = [e for e in es if e.get("dir") == "in" and e.get("t", "") >= SINCE and LATER.search(e.get("txt") or "")]
        if not hits:
            continue
        e = max(hits, key=lambda x: x["t"])
        said = e["t"][:10]
        if last_job[cid] > said or booked[cid] > said:
            continue
        txt = re.sub(r"\s+", " ", e.get("txt") or "").strip()
        at = max(0, LATER.search(txt).start() - 90)
        out.append((said, clients[cid]["n"], cid, e.get("ch"), txt[at:at + 190]))

    for said, name, cid, ch, txt in sorted(out, reverse=True):
        print("%s %s | %s [%s]\n    %s" % (said, ch, name, cid, txt))
    print("%d to look at (since %s). Already on the later list: %d" % (len(out), SINCE, len(have)))


if __name__ == "__main__":
    main()
