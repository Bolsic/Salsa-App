# Audio asset provenance

The bundled clave and conga one-shots come from the **FreePats World Percussion**
sound bank, version `2020-09-05`:

- Project page: https://freepats.zenvoid.org/Percussion/world-and-rare-percussion.html
- Release archive: https://github.com/freepats/world-percussion/releases/download/2020-09-05/WorldPercussion-SFZ%2BWAV-20200905.7z
- Release archive format: SFZ + WAV
- Downloaded for this project: 2026-08-01
- Release archive SHA-256: `71a17639bd1884e9a1698de6f801770931e848e41b99a35aa6763f5a876663b2`

The sound bank README states that its claves and congas are made from the Versilian
Community Sample Library created by Versilian Studios LLC and that the sound bank is
published under the Creative Commons CC0 1.0 public-domain dedication.

## Selected sources

| Web asset | Source file in the bank | Role |
|---|---|---|
| `public/audio/clave.wav` | `samples/Claves/01.wav` | Son-clave hits |
| `public/audio/conga_open.wav` | `samples/Conga/v3_01_01.wav` | Open tumbao tones |
| `public/audio/conga_slap.wav` | `samples/MutedConga/v2_02_01.wav` | Muted/slap beats |

Original source SHA-256 values:

```text
e5cdc31e287f6bbb5622cad68ecc65724776994ff979d29810ce4c6ad8523e53  samples/Claves/01.wav
d1551e908cece6c9b41baa8d22db9ac87de7814594ee6d00bbacecb1c7e0c0f8  samples/Conga/v3_01_01.wav
6e3517c5c5374f5ea0bd4938489ebae362c850855251585de2e1e207042e9dad  samples/MutedConga/v2_02_01.wav
```

Each source was converted with FFmpeg to mono, signed PCM16 WAV at 48 kHz. No reverb,
time stretching, or pitch shifting was applied.

## Bundled file hashes

```text
3f0eadee2863a6f28ad23105140da8238b69ae015ea6c50a71c6bf8e7e43c7e8  clave.wav
c019e84b58f527680ecf2fe548f7a1611ea3ec9ffb2b841eb1d384100d02a441  conga_open.wav
302819626963f1905c5adc3adfa84bbfa22222e51d1cdca5fadba55778bc1578  conga_slap.wav
```

License: https://creativecommons.org/publicdomain/zero/1.0/
