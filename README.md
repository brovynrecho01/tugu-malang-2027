# Tugu Malang 2027 | Live 3D New Year Countdown

![Three.js](https://img.shields.io/badge/Three.js-000000?style=flat-square&logo=threedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=flat-square&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)
![OpenStreetMap](https://img.shields.io/badge/OpenStreetMap-7EBC6F?style=flat-square&logo=openstreetmap&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-000000?style=flat-square&logo=vercel&logoColor=white)

Interactive 3D New Year's Eve 2027 live countdown set in **Alun-Alun Tugu Malang, East Java, Indonesia** (`-7.9771° S, 112.6340° E`). Built with **Vanilla Three.js**, real **OpenStreetMap** vector data, 100% procedural PBR & GLSL shaders, a cinematic drone tour, living instanced city traffic/crowds, and spatial **Web Audio API**.

---

## Key Features

### 1. Real-World Malang Mapping & Landmarks
* **Offline-Baked OSM Pipeline:** Extracts real roads, buildings, parks, and water geometry from the Overpass API into normalized local meter coordinates (`public/data/malang-tugu.json`) for fast initial loading.
* **Hero Landmarks:** Custom procedural 3D architecture for **Monumen Tugu Malang**, **Kolam Teratai**, **Balai Kota Malang**, **Gedung DPRD**, **Stasiun Malang Kota Baru** (with an animated passing train), **SPBU Buk Gluduk**, **SMA Negeri 1 Malang**, **Koramil**, **Kayutangan Heritage Street** (colonial shophouses & cafes), **Sungai Brantas**, and **Kampung Warna-Warni Jodipan** (North & South banks).
* **Grand NYE Concert Stage:** Positioned in front of Balai Kota Malang with rigging truss, LED countdown backdrop, stage wash lights, and animated volumetric sky-beam spotlights.
* **Malang Mountain Horizon:** Subtle distant silhouettes of **Gunung Kawi** (West), **Gunung Arjuno-Welirang & Penanggungan** (Northwest), and **Gunung Semeru** (East).

### 2. Cinematic Multi-Sector Drone Flight
* Synchronized dual `THREE.CatmullRomCurve3` splines (`positionCurve` + `lookAtCurve`) with cinema gimbal damping.
* **Flight Sequence:** Glides down **Kayutangan Heritage Street** -> climbs toward **Balai Kota Malang** -> settles at the **Alun-Alun Tugu Hero Hover Point** (`ALT: 22.0M`).
* Supports seamless switching between **Drone Auto-Hover** and **Free Orbit** mode, plus one-click flight replay.

### 3. Living City & NYE Traffic Engineering (`THREE.InstancedMesh`)
* **Sterile Car-Free Zone:** Road directly in front of Balai Kota and DPRD is barricaded and populated with a dense concert audience.
* **Rerouted Traffic Flows:** Active vehicle traffic follows authentic NYE rerouting across Jl. Tumapel, Jl. Kahuripan, Jl. Pattimura, and Jl. Kertanegara.
* **NYE Congestion Zones:** High-visibility bumper-to-bumper traffic jams and roadside parking along Kayutangan Heritage, Stasiun Kota Baru, and Jodipan.
* **High-Performance Instancing:** 800+ NPC pedestrians, vehicles, heritage streetlamps, and fractal trees rendered with minimal draw calls for smooth 60 FPS desktop / 30+ FPS mobile performance.

### 4. Real-Time WIB Countdown & Citywide 360° Fireworks
* **Timezone-Locked:** Hard-locked to `2027-01-01T00:00:00+07:00` (**WIB / Asia/Jakarta**) regardless of the visitor's local system timezone.
* **3-Zone Citywide Eruption:** At `00:00:00` (both real-time and Preview mode), object-pooled fireworks erupt simultaneously across **Zone 1** (Alun-Alun Tugu Hero), **Zone 2** (Mid-City), and **Zone 3** (360° Distant Skyline).
* **Instant Preview:** Includes `[ PREVIEW 00:00 ]` (T-10s simulation) and `[ TEST FIREWORKS ]` controls.

### 5. Spatial Web Audio Soundscape
* Powered by 5 curated **ElevenLabs SFX** layers (`public/audio/`) mixed dynamically via Web Audio API:
  * NYE Crowd Ambience (`crowd-nye-ambience.mp3`)
  * Grand Stage Live Music with distance lowpass & fireworks ducking (`stage-music-ambience.mp3`)
  * Night Traffic Jam (`traffic-jam-night.mp3`)
  * Cinematic Drone Movement & Hover (`drone-swoosh-hover.mp3`)
  * Spatial Stereo Fireworks Explosions prioritized for Alun-Alun Tugu (`fireworks-burst.mp3`)

### 6. Automatic Post-Event Archive Gate
* Automatically locks the 3D WebGL engine after **January 2, 2027 at 23:59:59 WIB** and displays a lightweight **Tactical Editorial Archive Screen** to preserve bandwidth.

---

## 11-Pillar Procedural Graphics Architecture

All visual assets are built with zero external image textures, adhering to 11 core procedural graphics techniques:

| Pillar | Implementation |
|---|---|
| **Planar Reflection** | Inverted reflection camera + Fresnel shader on Kolam Teratai & Sungai Brantas |
| **Flow Map** | Dual-phase UV advection shader for natural river & pond water flow |
| **Particle System** | Object-pooled fireworks, river mist wisps, and stage spotlight dust |
| **Displacement Mapping** | Procedural vertex noise on Sungai Brantas banks & distant mountain ridges |
| **Ambient Occlusion (AO)** | Grounded contact-shadow AO skirts under buildings, monuments, curbs, and vehicles |
| **Procedural Textures** | 100% Canvas 2D & GLSL generated asphalt, patterned paving, windows, and facades |
| **Fractal Trees** | Recursive mathematical branching geometry instanced via `THREE.InstancedMesh` |
| **Alpha Masking** | Alpha-tested (`alphaTest`) leaf-cluster cards and grass tufts |
| **Soft Shadows** | Tuned `PCFSoftShadowMap` with tight frustum around Alun-Alun Tugu |
| **Emissive + Bloom** | Balanced emissive lighting paired with `UnrealBloomPass` & `ACESFilmicToneMapping` |
| **Volumetric Lighting** | Custom Fresnel-faded sky-beam cones and heritage streetlamp halos |

---

## Project Structure

```text
tugu-malang-2027/
├── scripts/
│   └── fetch-osm.mjs           # Offline Overpass API fetcher & local meter normalizer
├── public/
│   ├── data/
│   │   └── malang-tugu.json    # Baked OpenStreetMap GeoJSON data
│   └── audio/                  # Spatial ElevenLabs SFX (.mp3) loops & bursts
├── src/
│   ├── main.ts                 # Entry point, Auto-Archive gate & render loop
│   ├── core/
│   │   ├── SceneManager.ts     # WebGLRenderer, ToneMapping & 12-stage graphics manager
│   │   ├── PostProcessing.ts   # EffectComposer & UnrealBloomPass
│   │   ├── TimeEngine.ts       # Real-time WIB (UTC+7) clock & T-10s simulator
│   │   └── AudioEngine.ts      # Spatial Web Audio mixer & ducking controller
│   ├── world/
│   │   ├── MapBuilder.ts       # Procedural roads, 3D curbs & 1-2 story city buildings
│   │   ├── Landmarks.ts        # Tugu, Balai Kota, DPRD, Stasiun, Buk Gluduk, Jodipan
│   │   ├── KayutanganDistrict.ts # Heritage shophouses, cafes & streetlighting
│   │   ├── NewYearStage.ts     # Grand concert stage, LED screen & sky-beams
│   │   ├── BrantasRiver.ts     # River channel, flow map & planar reflection
│   │   ├── Mountains.ts        # Distant Kawi, Arjuno, Penanggungan & Semeru silhouettes
│   │   ├── LightingSky.ts      # Night sky dome, fog & colonial streetlamps
│   │   └── FoliageSystem.ts    # Instanced fractal trees & alpha-masked foliage
│   ├── entities/
│   │   ├── CrowdSystem.ts      # Instanced countdown crowd, stage audience & walkers
│   │   ├── TrafficSystem.ts    # Instanced rerouted traffic, jams & roadside parking
│   │   └── TrainSystem.ts      # Animated passenger train at Stasiun Kota Baru
│   ├── vfx/
│   │   └── FireworksSystem.ts  # 3-zone citywide object-pooled fireworks engine
│   ├── camera/
│   │   └── DroneController.ts  # Dual-spline intro flight, hover drift & Orbit toggle
│   └── ui/
│       └── HudController.ts    # Tactical Drone Editorial HUD controller
├── index.html
├── vercel.json                 # Immutable caching for /data and /audio assets
└── package.json
```

---

## Getting Started

### Prerequisites
* **Node.js** v18+
* **npm** v9+

### Installation & Local Development

```bash
# 1. Clone the repository
git clone [https://github.com/brovynrecho01/tugu-malang-2027.git](https://github.com/brovynrecho01/tugu-malang-2027.git)
cd tugu-malang-2027

# 2. Install dependencies
npm install

# 3. (Optional) Re-fetch fresh OpenStreetMap data for Alun-Alun Tugu Malang
npm run fetch-map

# 4. Start local development server
npm run dev
```

### Production Build & Deploy (Vercel)

```bash
# Build production bundle
npm run build

# Deploy directly via Vercel CLI
npx vercel --prod
```

---

## Controls & Developer Shortcuts

### Public HUD Controls
* **`[ ▶ PREVIEW 00:00 ]`**: Starts a 10-second countdown simulation (`T-10s` -> `00:00:00`) triggering citywide fireworks.
* **`[ 🎆 TEST FIREWORKS ]`**: Launches an immediate firework burst in the sky.
* **`[ CAM: DRONE / ORBIT ]`**: Toggles between cinematic drone hover and interactive free-orbit camera.
* **`[ 🔊 AUDIO: ON / OFF ]`**: Unlocks and toggles the 5-layer spatial audio soundscape.
* **`[ REPLAY FLIGHT ]`**: Restarts the opening drone tour from Kayutangan Heritage Street.

### Internal Developer Utilities
* **Keyboard `[` and `]`**: Cycle through the internal **12 Graphic Terms** rendering stages (Stage 1 Wireframe -> Stage 12 Final Realistic).
* **URL `?testArchive=1`**: Preview the post-event Auto-Archive screen immediately.
* **URL `?forceLive=1`**: Bypass the January 2, 2027 expiration lock for portfolio demos.

---

## Credits & Attribution

* **Map Data:** © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors
* **Audio SFX:** Generated via ElevenLabs Sound Effects
* **Creator:** **Ahmad Syafii** ([@brovynrecho01](https://github.com/brovynrecho01) | Instagram: [@broahmadsyaf](https://instagram.com/broahmadsyaf))
