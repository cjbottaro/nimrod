// Branch-only visual probe. No input listeners, per-frame geometry reads or session dependencies.
export function mountSpinnerProbe(bar: HTMLElement) {
  let js!: HTMLSpanElement, canvas!: HTMLCanvasElement, svg!: SVGSVGElement;
  const strip = <span class="spinner-probe" aria-hidden="true">
    <span><span class="session-indicator" data-state="working"/>CSS</span>
    <span><span class="session-indicator probe-no-hint" data-state="working"/>No hint</span>
    <span><span class="session-indicator probe-angle" data-state="working"/>Angle</span>
    <span><span class="probe-gradient"/>Gradient</span>
    <span>
      <svg ref={svg} width="12" height="12" viewBox="0 0 12 12" fill="none" stroke-width="2">
        <circle cx="6" cy="6" r="5" stroke="var(--vscode-panel-border)"/>
        <path d="M2.464 2.464 A5 5 0 0 1 9.536 2.464" stroke="var(--vscode-progressBar-background)">
          <animateTransform attributeName="transform" type="rotate" from="0 6 6" to="360 6 6" dur="0.9s" repeatCount="indefinite"/>
        </path>
      </svg>
      SVG
    </span>
    <span><span class="probe-ring probe-element"/>Element</span>
    <span><span ref={js} class="probe-ring"/>JS</span>
    <span><canvas ref={canvas}/>Canvas</span>
  </span> as HTMLSpanElement;
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let origin = 0;
  function attach() {
    bar.append(strip);
    origin = performance.now();
  }
  attach();
  let frame: number | undefined;
  function start() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (motion?.matches) svg.pauseAnimations?.();
    else svg.unpauseAnimations?.();
    const size = Math.round(12 * window.devicePixelRatio);
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const style = getComputedStyle(js);
    const track = style.borderLeftColor, accent = style.borderTopColor;
    ctx?.scale(size / 12, size / 12);

    function draw(now: number) {
      // Same 900 ms period as sidebar-indicator-spin. Never count frames to advance time.
      const elapsed = motion?.matches ? 0 : Math.max(0, now - origin);
      const angle = (elapsed % 900) * Math.PI * 2 / 900;
      js.style.transform = `rotate(${angle}rad)`;
      if (ctx) {
        ctx.clearRect(0, 0, 12, 12);
        ctx.lineWidth = 2;
        ctx.strokeStyle = track;
        ctx.beginPath();
        ctx.arc(6, 6, 5, 0, 2 * Math.PI);
        ctx.stroke();
        ctx.strokeStyle = accent;
        ctx.beginPath();
        ctx.arc(6, 6, 5, angle - 3 * Math.PI / 4, angle - Math.PI / 4);
        ctx.stroke();
      }
      if (!motion?.matches) frame = requestAnimationFrame(draw);
    }
    draw(performance.now());
  }
  start();
  window.addEventListener('resize', start);
  motion?.addEventListener('change', start);
  return { attach, dispose() {
    window.removeEventListener('resize', start);
    motion?.removeEventListener('change', start);
    if (frame !== undefined) cancelAnimationFrame(frame);
    strip.remove();
  } };
}
