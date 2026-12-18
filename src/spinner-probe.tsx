// Branch-only visual probe. No input listeners, per-frame geometry reads or session dependencies.
export function mountSpinnerProbe(bar: HTMLElement) {
  let js!: HTMLSpanElement, canvas!: HTMLCanvasElement;
  const strip = <span class="spinner-probe" aria-hidden="true">
    <span><span class="session-indicator" data-state="working"/>CSS</span>
    <span><span ref={js} class="spinner-probe-js"/>JS</span>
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
