# Security

Last read: <YYYY-MM-DD> (re-read before every launch; fix a line that is no longer true before anyone relies on it)

Four answers, each a few lines. `security-reviewer` and `red-team` read this page first and judge against it. A stale line blinds them, so keep it true.

## Who uses it and where it runs

<Who: visitors, signed-in users, admin. Where: Cloudflare Worker, D1, public or behind a login, preview URLs.>

## What would hurt most

<The worst outcome in one or two lines: leaked user data, money taken, account takeover, defaced page. Name the asset.>

## Who could attack and how

<The realistic attacker and the way in: a stranger with the URL, a user reaching another user's data, a sibling `*.workers.dev` Worker, a leaked key, a forged webhook.>

## What we accept

<Risks we knowingly leave open, each with the reason and the date. "Nothing" is a valid answer.>
