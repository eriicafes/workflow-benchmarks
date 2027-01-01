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
| Start a run from a request: ms | 281 (279–284) | 282 (281–286)<br>**0.99x** | 376 (373–389)<br>**0.75x** | 15.3 (14.7–15.9)<br>**18.36x** |
| Run 1 step from a queue message: ms | 413 (410–505) | 439 (435–457)<br>**0.94x** | 385 (379–389)<br>**1.07x** | 22.0 (16.0–28.0)<br>**18.75x** |
| – CPU time: ms | 517 (512–550) | 545 (540–552)<br>**0.95x** | 388 (384–394)<br>**1.33x** | 7.94 (6.40–8.73)<br>**65.11x** |
| – the same again, now warm: ms | 12.0 (12.0–13.0) | 11.0 (11.0–12.0)<br>**1.09x** | 3.00 (2.00–4.00)<br>**4.00x** | 3.00 (3.00–4.00)<br>**4.00x** |
| Resume a hook after 500 steps: ms | 472 (467–475) | 489 (477–499)<br>**0.97x** | 405 (398–408)<br>**1.17x** | 38.5 (38.0–43.0)<br>**12.26x** |

## Compiled code deployed with the function

Node.js loads its compile cache (`NODE_COMPILE_CACHE`), and Go its compiled
native core (`WORKFLOW_CORE_CACHE_DIR`). Rust is compiled ahead of time and has
nothing to cache, so its numbers are the same as above.

| Measure | JS SDK 5.13.2 | Fork, native core | Go | Rust |
| --- | --- | --- | --- | --- |
| Start a run from a request: ms | 190 (188–194) | 189 (188–195)<br>**1.01x** | 33.8 (33.3–35.0)<br>**5.61x** | 15.3 (14.7–15.9)<br>**12.40x** |
| Run 1 step from a queue message: ms | 294 (288–310) | 317 (314–321)<br>**0.93x** | 42.0 (40.0–46.0)<br>**6.99x** | 22.0 (16.0–28.0)<br>**13.34x** |
| – CPU time: ms | 394 (390–397) | 418 (415–421)<br>**0.94x** | 38.3 (37.6–40.2)<br>**10.28x** | 7.94 (6.40–8.73)<br>**49.57x** |
| – the same again, now warm: ms | 11.5 (11.0–12.0) | 12.0 (11.0–12.0)<br>**0.96x** | 3.00 (3.00–7.00)<br>**3.83x** | 3.00 (3.00–4.00)<br>**3.83x** |
| Resume a hook after 500 steps: ms | 338 (333–344) | 355 (351–363)<br>**0.95x** | 64.0 (55.0–66.0)<br>**5.27x** | 38.5 (38.0–43.0)<br>**8.77x** |
