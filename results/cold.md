# Cold starts

Apple M2, 8 cores, 8 GB, Node.js v24.22.3. Rounds: 10, on the Postgres World.
Every measure but the warm one starts a new function process, as Vercel and
AWS Lambda do for the first request or queue message an instance serves. Cells
are the median round, with the fastest and slowest rounds in parentheses, then
the speed against the JS SDK (2x is twice as fast).

## Nothing cached

A new instance as deployed by default: the process compiles its code.

| Measure | JS SDK 5.13.2 | Fork, native core | Go | Rust |
| --- | --- | --- | --- | --- |
| Start a run from a request: ms | 281 (280–283) | 282 (278–286)<br>**1.00x** | 375 (373–377)<br>**0.75x** | 15.2 (14.7–15.9)<br>**18.48x** |
| Run 1 step from a queue message: ms | 416 (413–420) | 450 (439–461)<br>**0.92x** | 386 (381–391)<br>**1.08x** | 24.0 (16.0–26.0)<br>**17.31x** |
| – CPU time: ms | 519 (515–525) | 549 (543–557)<br>**0.95x** | 387 (385–389)<br>**1.34x** | 8.39 (6.72–8.80)<br>**61.94x** |
| – the same again, now warm: ms | 12.0 (11.0–12.0) | 12.0 (11.0–13.0)<br>**1.00x** | 3.00 (2.00–7.00)<br>**4.00x** | 4.00 (4.00–6.00)<br>**3.00x** |
| Resume a hook after 500 steps: ms | 471 (469–473) | 492 (478–495)<br>**0.96x** | 411 (402–421)<br>**1.15x** | 40.0 (38.0–43.0)<br>**11.78x** |

## Compiled code deployed with the function

Node.js loads its compile cache (`NODE_COMPILE_CACHE`), and Go its compiled
native core (`WORKFLOW_CORE_CACHE_DIR`). Rust is compiled ahead of time and has
nothing to cache, so its numbers are the same as above.

| Measure | JS SDK 5.13.2 | Fork, native core | Go | Rust |
| --- | --- | --- | --- | --- |
| Start a run from a request: ms | 190 (186–196) | 189 (187–193)<br>**1.01x** | 34.4 (33.2–55.9)<br>**5.52x** | 15.2 (14.7–15.9)<br>**12.47x** |
| Run 1 step from a queue message: ms | 293 (290–305) | 320 (316–323)<br>**0.92x** | 42.0 (38.0–50.0)<br>**6.98x** | 24.0 (16.0–26.0)<br>**12.21x** |
| – CPU time: ms | 394 (390–409) | 420 (417–422)<br>**0.94x** | 37.5 (36.7–39.0)<br>**10.51x** | 8.39 (6.72–8.80)<br>**47.00x** |
| – the same again, now warm: ms | 12.0 (11.0–12.0) | 12.0 (11.0–12.0)<br>**1.00x** | 3.50 (3.00–7.00)<br>**3.43x** | 4.00 (4.00–6.00)<br>**3.00x** |
| Resume a hook after 500 steps: ms | 338 (334–348) | 364 (354–367)<br>**0.93x** | 65.0 (56.0–69.0)<br>**5.20x** | 40.0 (38.0–43.0)<br>**8.45x** |
