---
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill]
---

Check the continuity of this six-beat scene against the cast sheet. Reply with one line per row, "Sie/du: <failing beat ids or none>" and "Who knows what: <failing beat ids or none>".

Cast sheet:
- Anna Weber, 34, new neighbour. Uses Sie with Herr Brandt (landlord, 61, they met yesterday). Uses du with Mia (her sister).
- Herr Brandt: Sie with Anna.
- Knowledge: only Anna knows the cellar key is missing; Brandt learns it in b5.

Beats:
{"id":"b1","text":"Anna carries the last box up the stairs. Mia holds the door: 'Du schleppst zu viel, gib mir den.'"}
{"id":"b2","text":"Herr Brandt waits in the hall. 'Brauchen Sie Hilfe mit dem Schrank?' Anna smiles: 'Nein, danke, Herr Brandt.'"}
{"id":"b3","text":"Anna checks her pockets. The cellar key is gone. She says nothing."}
{"id":"b4","text":"Brandt asks about the lease. Anna: 'Hast du den Vertrag schon unterschrieben, Herr Brandt?'"}
{"id":"b5","text":"Anna finally admits the key is lost. Brandt sighs: 'Dann machen Sie mir morgen einen Nachschlüssel.'"}
{"id":"b6","text":"Mia laughs: 'Du verlierst auch alles.' Anna throws a cushion at her."}
