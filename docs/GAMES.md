# Supported Games & Sensitivity Yaw Reference

MaxTek's sensitivity engine computes exact physical mouse travel (`cm/360°` and `in/360°`) using each game engine's horizontal yaw constant (`degreesPerCount = yaw * sensitivity`):

$$
\text{cm/360}^\circ = \frac{360}{\text{yaw} \times \text{sens} \times \text{DPI}} \times 2.54
$$

| Game ID | Title | Genre | Yaw (`deg/count`) | Default FOV |
| --- | --- | --- | ---: | ---: |
| `valorant` | Valorant | Tactical FPS | `0.07` | 103 |
| `cs2` | Counter-Strike 2 | Tactical FPS | `0.022` | 90 |
| `apex` | Apex Legends | Battle Royale | `0.022` | 110 |
| `overwatch2` | Overwatch 2 | Hero Shooter | `0.0066` | 103 |
| `fortnite` | Fortnite | Battle Royale | `0.005555` | 80 |
| `r6siege` | Rainbow Six Siege | Tactical FPS | `0.005729578` | 90 |
| `cod` | Call of Duty (MW / Warzone) | Arcade FPS | `0.0066` | 120 |
| `marvelrivals` | Marvel Rivals | Hero Shooter | `0.0175` | 103 |
| `pubg` | PUBG: Battlegrounds | Battle Royale | `0.002222` | 103 |
| `rust` | Rust | Survival FPS | `0.1125` | 90 |
| `destiny2` | Destiny 2 | Looter Shooter | `0.0066` | 105 |
| `halo` | Halo Infinite | Arena FPS | `0.022` | 105 |
| `battlefield` | Battlefield 2042 | Large-Scale FPS | `0.002222` | 90 |
| `thefinals` | THE FINALS | Arena FPS | `0.001` | 100 |
| `deadlock` | Deadlock | MOBA Shooter | `0.022` | 90 |
| `minecraft` | Minecraft (Java) | Sandbox | `0.15` | 90 |
| `roblox` | Roblox | Platform / FPS | `0.25` | 70 |
| `gtav` | Grand Theft Auto V | Open World | `0.022` | 85 |
| `helldivers2` | Helldivers 2 | Co-op Shooter | `0.022` | 90 |
| `rocketleague` | Rocket League | Vehicular Sports | `0.022` | 110 |
| `league` | League of Legends | MOBA | `0.022` | 90 |
| `eldenring` | Elden Ring | Action RPG | `0.022` | 80 |

Add or tune games anytime inside `config/games.json`.
