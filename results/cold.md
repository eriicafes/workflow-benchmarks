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
| Start a run from a request: ms | 282 (278–291) | 283 (280–286)<br>**0.99x** | 378 (374–468)<br>**0.74x** | 15.0 (14.7–17.1)<br>**18.81x** |
| Run 1 step from a queue message: ms | 421 (412–459) | 452 (437–468)<br>**0.93x** | 387 (381–398)<br>**1.09x** | 26.0 (16.0–28.0)<br>**16.19x** |
| – CPU time: ms | 528 (513–558) | 548 (543–572)<br>**0.96x** | 390 (383–396)<br>**1.36x** | 8.61 (6.73–9.03)<br>**61.36x** |
| – the same again, now warm: ms | 12.0 (11.0–12.0) | 12.0 (11.0–13.0)<br>**1.00x** | 4.00 (3.00–7.00)<br>**3.00x** | 4.00 (4.00–6.00)<br>**3.00x** |
| Resume a hook after 500 steps: ms | 470 (457–483) | 492 (478–553)<br>**0.95x** | 410 (398–434)<br>**1.15x** | 39.0 (38.0–43.0)<br>**12.04x** |

## Compiled code deployed with the function

Node.js loads its compile cache (`NODE_COMPILE_CACHE`), and Go its compiled
native core (`WORKFLOW_CORE_CACHE_DIR`). Rust is compiled ahead of time and has
nothing to cache, so its numbers are the same as above.

| Measure | JS SDK 5.13.2 | Fork, native core | Go | Rust |
| --- | --- | --- | --- | --- |
| Start a run from a request: ms | 189 (186–197) | 189 (186–203)<br>**1.00x** | 34.1 (33.3–34.7)<br>**5.53x** | 15.0 (14.7–17.1)<br>**12.60x** |
| Run 1 step from a queue message: ms | 293 (284–328) | 319 (307–345)<br>**0.92x** | 42.0 (34.0–47.0)<br>**6.98x** | 26.0 (16.0–28.0)<br>**11.27x** |
| – CPU time: ms | 394 (389–425) | 419 (413–433)<br>**0.94x** | 37.6 (37.0–39.0)<br>**10.48x** | 8.61 (6.73–9.03)<br>**45.83x** |
| – the same again, now warm: ms | 12.0 (11.0–13.0) | 12.0 (11.0–12.0)<br>**1.00x** | 4.00 (3.00–7.00)<br>**3.00x** | 4.00 (4.00–6.00)<br>**3.00x** |
| Resume a hook after 500 steps: ms | 341 (329–357) | 355 (350–367)<br>**0.96x** | 65.0 (58.0–69.0)<br>**5.25x** | 39.0 (38.0–43.0)<br>**8.74x** |
