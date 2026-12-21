# Social learnings

What earlier posts and other people's runs taught. One line per lesson, dated, source or project
named; newest last; merge duplicates.

## From other people's runs (research 2026-10-12 and 2026-10-17)

- 2026-10-12 (Larry, OpenClaw): an agent posting daily TikTok photo slideshows to drafts, the founder adding a sound and posting by hand, reported millions of views and paying users; copy the drafts loop and slideshows as a format.
- 2026-10-12 (app founders): dozens of fake persona accounts per app get mass-banned and count as inauthentic behaviour; one honest account per brand.
- 2026-10-12 (faceless channels): stock clips plus a robot voice get marked unoriginal and lose reach and payouts.
- 2026-10-12 (TikTok heuristics, tiktok-skills): completion, rewatch, shares and saves beat likes; a swipe in the first 2 s is the heaviest negative.
- 2026-10-12 (many): browser upload bots and cookie uploaders get accounts flagged; official API through an audited service only.
- 2026-10-17 (ManyChat-style bots): "comment X and I DM you" plus a follower check works on Instagram through the official Messaging API; cold DMs and mass messages do not.
- 2026-10-18 (Postiz blog, Larry runs): four new accounts that direct-posted by API were shadowbanned within a week; drafts only until 30 days old and 20 posts, then add posting-time jitter.
- 2026-10-18 (Postiz blog): real photos got 2.3x the saves of AI-made slides; one hook repeated for two weeks went flat; a self-hosted scheduler broke on OAuth refresh and a full disk.
- 2026-10-18 (Bitdefender, CloudSEK): fake brand deals are a main way creator accounts get taken over (malware "contracts", login links); run the scam check in `roles/deals.md`.

## Our accounts

- 2026-10-26 (Y-Land brag, first full run): the brief changed three times because the style profile and the audience rule arrived after it; the Critic failed the /brag cut 3/5 on loudness, safe zones and a headline collision; yskills saw a jittering carousel before any motion check; "upload" fitted two files. Fixes: `pipeline.md` (read rules before the brief, pre-Critic checks, exact file in an approval).

- 2026-10-12 (Y-Land): polished promos got about 300 views; film real play as a player would (`video-studio` learnings).
- 2026-10-26 (@xyskillsx, 30 own videos watched): every hit (69k-509k) is his face plus one ironic caption from frame 1, 7-9 s, 0-5 cuts; faceless travel clips stay at 250-1.1k (food is a second lane, line below); style profile in `xyskillsx-style.md`.
- 2026-10-26 (@xyskillsx): a caption that asks the viewer something (KBBQ, 5.7k) or roasts himself ("only 30 followers", 406 comments) earns the comments; plain scenery earns none.
- 2026-10-26 (@xyskillsx): builder content in designed cards read as an app ad (Y-Land, 284 views); the tech flex told as a meme (hand-tracking filter, 277k) is his best non-face lane.
- 2026-10-26 (Metricool): the connector has no saves and no history before the connect date; saves and older follower numbers come from TikTok Studio. Draft cancel trap: `docs/tech-traps.md` (`claude-setup/docs/tech-traps.md`).
- 2026-10-26 (@xyskillsx, Metricool May-Oct): food with a joke or a real recipe is his second hit lane (6 of the top 15, 5-22k); outliers are driven by shares (3,550 on the 73k video vs his usual 0-5); a personal TikTok account returns no watch time, completion or traffic source through the API, only a Business account does, and that costs the trending-sound library (commercial music only), so his account stays personal and completion comes from TikTok Studio.
- 2026-10-26 (@xyskillsx, Q&A test video): the two "typos" in his burned-in captions were jokes (an old name, a deliberate cut-off); the Editor and Critic flagged them and a caption said "I still can't explain it". His own odd spellings are never errors: ask first (`xyskillsx-style.md`, Never).
- 2026-11-18 (Editor, social PR 81): phone clips carry GPS in the container (`location` tag) and the app's `/media/` is public, so the gate failed two videos; for his own phone and camera footage only, strip location and Exif tags (`ffmpeg -map 0 -map_metadata -1 -map_chapters -1 -c copy`, re-save posters without Exif) before it goes into `public/media`; this never touches AI-provenance tags, which stay (social docs/DRAFTS.md).
- 2026-11-18 (daily round): two fixed-date tests in social went red on every push once their October slots passed and blocked Workers Builds; tests use a pinned clock or relative slots (social PR 83). A real-footage pool (R1 Hanoi 4.47, R2 back-at-work 4.60) is only a baseline filler; the plan forecast 250-400 views, not a result; food-with-a-joke footage from him is still the missing hit lane.
- 2026-11-18 (yskills, daily round): he deleted both real-footage drafts (R1, R2): "keine Video-Ideen". An empty pool is never filled from his raw or training footage; with no idea queued the round reports "pool empty, no idea queued" and asks for ideas in one line. This overrides the "baseline filler" line above. Check 2026-12-21: pool still empty, one idea in feed already drafted, his own uploads already posted or removed.
