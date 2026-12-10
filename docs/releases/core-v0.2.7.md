# Meowcal Core 0.2.7

Automatic picks the lighter backend when several keep up with subtitles. Calibration warms the engine before it scores anything, counts a backend as fast enough within 1.5× of the fastest one, and then prefers the lowest CPU time and memory. On Snapdragon laptops this usually selects the NPU over the CPU. Profiles calibrated by earlier versions are measured again once.

Engine setup measures physically installed memory, so an 8 GB computer is no longer refused because Windows reserves part of it for graphics. When a subtitle finishes, a CPU recovery worker that is no longer needed is stopped in the background instead of delaying the response.
