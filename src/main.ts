import './style.css';

// Strictly locked auto-archive cutoff: 2 January 2027, 23:59:59 WIB (Asia/Jakarta, UTC+7)
const EXPIRATION_TIMESTAMP = Date.parse('2027-01-02T23:59:59+07:00');

function renderArchiveScreen(
  canvas: HTMLCanvasElement,
  hudRoot: HTMLElement,
  archiveRoot: HTMLElement
): void {
  // Completely hide live 3D canvas & HUD (zero Three.js, WebGL, OSM JSON, or AudioEngine usage)
  canvas.style.display = 'none';
  hudRoot.style.display = 'none';
  archiveRoot.classList.remove('hidden');

  archiveRoot.innerHTML = `
    <main class="font-editorial flex min-h-screen w-full flex-col justify-between bg-[#050811] px-5 py-6 text-[#F4F4F0] sm:px-10 sm:py-8">
      <!-- TOP TELEMETRY STRIP -->
      <header class="flex flex-wrap items-center justify-between gap-3 border-b border-[#F4F4F0]/18 pb-4">
        <div class="flex items-center gap-2.5">
          <span class="inline-block h-2 w-2 bg-[#FF4D00]"></span>
          <span class="font-mono-tech text-[11px] font-semibold uppercase tracking-[0.22em] text-[#FF4D00]">
            ● TRANSMISSION ENDED // ARCHIVED
          </span>
        </div>
        <span class="font-mono-tech text-[10px] uppercase tracking-[0.16em] text-[#F4F4F0]/55">
          ALUN-ALUN TUGU MALANG · -7.9771° S, 112.6340° E
        </span>
      </header>

      <!-- CENTER EDITORIAL ARCHIVE STATEMENT -->
      <section class="mx-auto my-12 w-full max-w-3xl border border-[#F4F4F0]/18 bg-[#050811] p-7 sm:p-12">
        <div class="font-mono-tech mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-[#F4F4F0]/18 pb-3 text-[10px] uppercase tracking-[0.2em] text-[#F4F4F0]/60">
          <span>MISSION LOG // NYE 2027</span>
          <span>UTC+7 (WIB) · ARCHIVE LOCKED</span>
        </div>

        <h1 class="text-3xl font-bold uppercase tracking-[0.08em] text-[#F4F4F0] sm:text-5xl">
          TERIMA KASIH MALANG 2027
        </h1>

        <p class="mt-5 max-w-xl text-sm leading-relaxed text-[#F4F4F0]/75 sm:text-base">
          Interactive 3D New Year Countdown — Alun-Alun Tugu Malang. Siaran langsung telah berakhir pada 2 Januari 2027.
        </p>

        <div class="font-mono-tech mt-8 grid grid-cols-1 gap-px border border-[#F4F4F0]/18 bg-[#F4F4F0]/18 text-[11px] sm:grid-cols-3">
          <div class="bg-[#050811] p-3.5">
            <div class="text-[9px] uppercase tracking-[0.18em] text-[#F4F4F0]/45">SECTOR</div>
            <div class="mt-1 font-medium text-[#F4F4F0]">KOTA MALANG</div>
          </div>
          <div class="bg-[#050811] p-3.5">
            <div class="text-[9px] uppercase tracking-[0.18em] text-[#F4F4F0]/45">ARCHIVE DATE</div>
            <div class="mt-1 font-medium text-[#F4F4F0]">02 JAN 2027 // 23:59 WIB</div>
          </div>
          <div class="bg-[#050811] p-3.5">
            <div class="text-[9px] uppercase tracking-[0.18em] text-[#F4F4F0]/45">FEED STATUS</div>
            <div class="mt-1 font-medium text-[#FF4D00]">OFFLINE // STANDBY</div>
          </div>
        </div>
      </section>

      <!-- MINIMALIST EDITORIAL FOOTER CREDIT -->
      <footer class="flex flex-col items-start justify-between gap-3 border-t border-[#F4F4F0]/18 pt-4 sm:flex-row sm:items-center">
        <p class="font-mono-tech text-[10px] uppercase tracking-[0.16em] text-[#F4F4F0]/50">
          TUGU MALANG 2027 · DIGITAL TWIN ARCHIVE
        </p>
        <div class="font-mono-tech flex items-center gap-4 text-[11px] uppercase tracking-[0.14em]">
          <a
            href="https://github.com/brovynrecho01"
            target="_blank"
            rel="noopener noreferrer"
            class="border border-[#F4F4F0]/18 px-3 py-1.5 text-[#F4F4F0]/85 transition-colors hover:border-[#FF4D00] hover:text-[#FF4D00]"
          >
            GITHUB // BROVYNRECHO01
          </a>
          <a
            href="https://instagram.com/broahmadsyaf"
            target="_blank"
            rel="noopener noreferrer"
            class="border border-[#F4F4F0]/18 px-3 py-1.5 text-[#F4F4F0]/85 transition-colors hover:border-[#FF4D00] hover:text-[#FF4D00]"
          >
            IG // @BROAHMADSYAF
          </a>
        </div>
      </footer>
    </main>
  `;
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root');
  const archiveRoot = document.getElementById('archive-root');

  if (!canvas || !hudRoot || !archiveRoot) {
    throw new Error('Missing #scene-canvas, #hud-root, or #archive-root mount elements');
  }

  const params = new URLSearchParams(window.location.search);
  const testArchive = params.get('testArchive') === '1';
  const forceLive = params.get('forceLive') === '1';
  const debugMode = params.get('debug') === '1';

  const isExpired = Date.now() > EXPIRATION_TIMESTAMP;

  // Auto-Archive Gate: skip loading Three.js, WebGL, OSM JSON, and AudioEngine entirely when archived
  if (!forceLive && (testArchive || isExpired)) {
    renderArchiveScreen(canvas, hudRoot, archiveRoot);
    return;
  }

  const { launchLiveExperience } = await import('./liveApp');
  await launchLiveExperience(canvas, hudRoot, debugMode);
}

void bootstrap();
