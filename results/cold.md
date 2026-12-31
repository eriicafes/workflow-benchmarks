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
| Start a run from a request: ms | 282 (281–286) | 284 (282–287)<br>**0.99x** | 376 (374–461)<br>**0.75x** | 15.3 (14.4–17.0)<br>**18.47x** |
| Run 1 step from a queue message: ms | 414 (411–429) | 441 (440–460)<br>**0.94x** | 386 (380–406)<br>**1.07x** | 25.0 (16.0–26.0)<br>**16.54x** |
| – CPU time: ms | 518 (516–535) | 547 (546–553)<br>**0.95x** | 385 (383–393)<br>**1.35x** | 8.70 (6.75–8.78)<br>**59.62x** |
| – the same again, now warm: ms | 12.0 (11.0–12.0) | 12.0 (11.0–14.0)<br>**1.00x** | 4.00 (2.00–7.00)<br>**3.00x** | 4.00 (3.00–7.00)<br>**3.00x** |
| Resume a hook after 500 steps: ms | 472 (469–478) | 493 (478–506)<br>**0.96x** | 410 (403–418)<br>**1.15x** | 42.5 (38.0–44.0)<br>**11.09x** |

## Compiled code deployed with the function

Node.js loads its compile cache (`NODE_COMPILE_CACHE`), and Go its compiled
native core (`WORKFLOW_CORE_CACHE_DIR`). Rust is compiled ahead of time and has
nothing to cache, so its numbers are the same as above.

| Measure | JS SDK 5.13.2 | Fork, native core | Go | Rust |
| --- | --- | --- | --- | --- |
| Start a run from a request: ms | 190 (188–207) | 189 (187–217)<br>**1.00x** | 33.6 (33.3–34.4)<br>**5.67x** | 15.3 (14.4–17.0)<br>**12.45x** |
| Run 1 step from a queue message: ms | 292 (289–295) | 320 (316–336)<br>**0.91x** | 42.0 (37.0–47.0)<br>**6.95x** | 25.0 (16.0–26.0)<br>**11.68x** |
| – CPU time: ms | 393 (388–395) | 420 (417–428)<br>**0.94x** | 37.1 (36.5–38.2)<br>**10.58x** | 8.70 (6.75–8.78)<br>**45.19x** |
| – the same again, now warm: ms | 12.0 (12.0–13.0) | 11.0 (11.0–12.0)<br>**1.09x** | 3.50 (3.00–6.00)<br>**3.43x** | 4.00 (3.00–7.00)<br>**3.00x** |
| Resume a hook after 500 steps: ms | 338 (333–345) | 362 (352–366)<br>**0.93x** | 67.5 (58.0–70.0)<br>**5.01x** | 42.5 (38.0–44.0)<br>**7.95x** |
