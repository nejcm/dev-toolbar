import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Everything here is accessible on purpose: the rules an a11y scan reports are asserted by name, so
 * an alt-less image or an untitled iframe would break e2e.
 */

interface GalleryImage {
  src: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
}

/**
 * Past the 500 ms in which a layout shift counts as caused by input: rendered straight from the
 * click, the shift would never reach `CLS`.
 */
const SETTLE_MS = 900;

/**
 * The page's LCP element on a cold load. It carries `width` and `height`, so it reserves its box
 * and `CLS` stays at zero.
 */
export function HeroFigure() {
  return (
    <figure className="pg-hero">
      <img
        className="pg-hero-image"
        src="/media/hero.svg"
        width={1600}
        height={460}
        alt="The dev-toolbar wordmark over an abstract indigo gradient."
        fetchPriority="high"
        decoding="async"
        data-testid="hero-image"
      />
      <figcaption>
        The widest painted element on the page, so it is what <code>LCP</code>{" "}
        reports. It declares <code>width</code> and <code>height</code>, so it
        costs <code>CLS</code> nothing.
      </figcaption>
    </figure>
  );
}

/**
 * "Reserve space" sets `width` and `height`: without them every image shifts the page as it
 * decodes, and `CLS` climbs.
 */
export function MediaGallery() {
  const [images, setImages] = useState<GalleryImage[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "settling" | "ready" | "error">(
    "idle",
  );
  const [sized, setSized] = useState(false);
  const [lazy, setLazy] = useState(true);
  const [generation, setGeneration] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );

  const load = useCallback(() => {
    clearTimeout(timer.current);
    setImages([]);
    setStatus("loading");
    // `<img>` loads go through neither `fetch` nor `XMLHttpRequest`, so only the manifest shows in
    // the network list.
    void fetch(`/media/gallery.json?v=${Date.now()}`)
      .then((response) => {
        if (!response.ok) throw new Error(`gallery manifest: ${response.status}`);
        return response.json() as Promise<{ images: GalleryImage[] }>;
      })
      .then((body) => {
        setStatus("settling");
        timer.current = setTimeout(() => {
          setImages(body.images);
          setGeneration((value) => value + 1);
          setStatus("ready");
        }, SETTLE_MS);
      })
      .catch(() => {
        setStatus("error");
      });
  }, []);

  return (
    <section className="pg-card pg-media-demo">
      <h2>Load some images</h2>
      <p>
        The gallery fetches <code>/media/gallery.json</code> and then, {SETTLE_MS}{" "}
        ms later, renders what it names. The delay is the point: a layout shift
        inside 500 ms of a click is attributed to the click and never counted, so
        without it the page would jump and <code>CLS</code> would still read{" "}
        <code>0.000</code>.
      </p>
      <div className="pg-controls">
        <button type="button" className="pg-button" data-testid="media-load" onClick={load}>
          {status === "idle" ? "Load the gallery" : "Load again"}
        </button>
        <button
          type="button"
          className="pg-button"
          data-testid="media-sized"
          title="Whether each <img> declares width and height. Off means no reserved box, and every decode shifts the page."
          onClick={() => setSized((value) => !value)}
        >
          Reserve space: {sized ? "on" : "off"}
        </button>
        <button
          type="button"
          className="pg-button"
          data-testid="media-lazy"
          onClick={() => setLazy((value) => !value)}
        >
          loading: {lazy ? "lazy" : "eager"}
        </button>
        <button
          type="button"
          className="pg-button"
          data-testid="media-clear"
          onClick={() => {
            clearTimeout(timer.current);
            setImages([]);
            setStatus("idle");
          }}
        >
          Clear
        </button>
        <output className="pg-readout" data-testid="media-status">
          {status} · {images.length} loaded
        </output>
      </div>

      {/* A fresh element per switch: React would keep the already-laid-out image, with nothing
         left to shift. */}
      <div
        className="pg-media-grid"
        data-testid="media-grid"
        key={`${String(sized)}-${String(lazy)}-${generation}`}
      >
        {images.map((image) => (
          <figure className="pg-media-figure" data-pg-sized={String(sized)} key={image.src}>
            <img
              className="pg-media-image"
              src={image.src}
              alt={image.alt}
              loading={lazy ? "lazy" : "eager"}
              decoding="async"
              {...(sized ? { width: image.width, height: image.height } : {})}
            />
            <figcaption>
              {image.caption} · {image.width}×{image.height}
            </figcaption>
          </figure>
        ))}
      </div>

      {status === "error" ? (
        <p data-testid="media-error">
          The manifest did not load. That is a row in the network list too, and{" "}
          <code>diagnostics</code> caught the <code>console.error</code>.
        </p>
      ) : null}
    </section>
  );
}

/** YouTube's oldest public video: short, and unlikely to be taken down. */
const DEFAULT_VIDEO_ID = "jNQXAC9IVRw";

/** Nothing reaches `youtube-nocookie.com` until the poster is clicked. */
export function VideoEmbed() {
  const [videoId, setVideoId] = useState(DEFAULT_VIDEO_ID);
  const [playing, setPlaying] = useState(false);

  return (
    <section className="pg-card pg-embed-demo">
      <h2>Embed a video</h2>
      <p>
        Nothing is requested until you press play — then this becomes a real
        cross-origin <code>&lt;iframe&gt;</code>, which is the hardest thing on a
        page for a fixed bar to coexist with. Four things to check:
      </p>
      <ul>
        <li>
          The bar, its panel, its overflow popup and <code>⌘K</code> all draw{" "}
          <em>over</em> the player. An iframe creates its own stacking context
          and third-party embeds set their own <code>z-index</code>; core&apos;s
          portal has to win anyway.
        </li>
        <li>
          Turn on <em>Element inspector</em> and <em>Layout boxes</em>: the
          overlays draw over the player and pass the click through to it. An
          iframe is one box to the inspector — it cannot see inside, and should
          not pretend to.
        </li>
        <li>
          Click inside the player, then press <code>Cmd+Shift+.</code> or{" "}
          <code>⌘K</code>: nothing happens. A cross-origin iframe keeps its own
          keystrokes, so core&apos;s listener never sees them. Click this page
          again and both come back. That is a property of the web, not a bug in
          the bar — and worth knowing before you file one.
        </li>
        <li>
          Take the player fullscreen. The bar is portalled to{" "}
          <code>&lt;body&gt;</code>, which is not inside the fullscreen element,
          so it disappears for the duration and comes back on exit — with
          position, panel and height intact.
        </li>
      </ul>

      <div className="pg-controls">
        <label className="pg-field">
          Video id
          <input
            type="text"
            value={videoId}
            size={14}
            data-testid="embed-id"
            onChange={(event) => setVideoId(event.target.value.trim())}
          />
        </label>
        {playing ? (
          <button
            type="button"
            className="pg-button"
            data-testid="embed-remove"
            onClick={() => setPlaying(false)}
          >
            Unload the player
          </button>
        ) : null}
      </div>

      <div className="pg-embed-frame">
        {playing ? (
          <iframe
            className="pg-embed-iframe"
            title={`YouTube player for video ${videoId}`}
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0`}
            allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            data-testid="embed-iframe"
          />
        ) : (
          <button
            type="button"
            className="pg-embed-facade"
            data-testid="embed-play"
            onClick={() => setPlaying(true)}
          >
            <img
              className="pg-embed-poster"
              src="/media/embed-poster.svg"
              width={1280}
              height={720}
              alt=""
              loading="lazy"
              decoding="async"
            />
            <span className="pg-embed-play">
              <span aria-hidden="true">▶</span> Load the player
            </span>
          </button>
        )}
      </div>
    </section>
  );
}

type StageMode = "off" | "smooth" | "heavy";

/** Over one 60 Hz frame budget, on purpose. */
const HEAVY_FRAME_MS = 24;

/**
 * A loop that does slightly too much every frame, unlike the single long task in "Drive the
 * metrics". It counts the same frames as the `fps` chip.
 */
export function CanvasStage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<StageMode>("off");
  const [fps, setFps] = useState(0);

  useEffect(() => {
    if (mode === "off") {
      setFps(0);
      return;
    }
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    let frame = 0;
    let running = true;
    let frames = 0;
    let since = performance.now();

    const draw = (now: number) => {
      if (!running) return;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const width = canvas.clientWidth * ratio;
      const height = canvas.clientHeight * ratio;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const style = getComputedStyle(canvas);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.strokeStyle = style.getPropertyValue("--pg-brand").trim() || "#5e6ad2";
      context.lineWidth = ratio;
      const t = now / 1000;
      for (let index = 0; index < 180; index += 1) {
        const phase = index / 180;
        const radius = (Math.min(canvas.width, canvas.height) / 2) * (0.15 + phase * 0.8);
        const angle = t * (0.3 + phase) + phase * Math.PI * 4;
        context.globalAlpha = 0.08 + phase * 0.25;
        context.beginPath();
        context.arc(
          canvas.width / 2 + Math.cos(angle) * radius * 0.25,
          canvas.height / 2 + Math.sin(angle) * radius * 0.25,
          radius * 0.4,
          0,
          Math.PI * 2,
        );
        context.stroke();
      }
      context.globalAlpha = 1;

      if (mode === "heavy") {
        // Real synchronous work, so the profiler sees a long task.
        const until = performance.now() + HEAVY_FRAME_MS;
        let sink = 0;
        while (performance.now() < until) sink += Math.sqrt(sink + 1);
        if (sink === Number.POSITIVE_INFINITY) context.fillText("", 0, 0);
      }

      frames += 1;
      if (now - since >= 500) {
        setFps(Math.round((frames * 1000) / (now - since)));
        frames = 0;
        since = now;
      }
      frame = requestAnimationFrame(draw);
    };

    frame = requestAnimationFrame(draw);
    return () => {
      running = false;
      cancelAnimationFrame(frame);
    };
  }, [mode]);

  return (
    <section className="pg-card pg-canvas-demo">
      <h2>Animate something</h2>
      <p>
        The <code>fps</code> chip counts delivered frames and the{" "}
        <code>jank</code> chip dropped ones, both over a rolling five seconds.{" "}
        <em>Smooth</em> should cost them nothing. <em>Heavy</em> spends{" "}
        {HEAVY_FRAME_MS} ms of real arithmetic inside every frame — more than a
        60 Hz budget — so both chips go red and stay there, which is a different
        failure from the one-off spike <em>Block 300 ms</em> produces.
      </p>
      <p>
        In a background tab <code>requestAnimationFrame</code> stops: the readout
        freezes at its last value, and once their five-second windows empty the{" "}
        <code>fps</code> and <code>jank</code> chips read <code>—</code>. Both
        collectors discard the gap instead of billing you ten seconds of dropped
        frames for a window you were not looking at.
      </p>
      <div className="pg-controls">
        {(["off", "smooth", "heavy"] as const).map((value) => (
          <button
            type="button"
            className="pg-button"
            key={value}
            aria-pressed={mode === value}
            data-testid={`anim-${value}`}
            onClick={() => setMode(value)}
          >
            {value}
          </button>
        ))}
        <output className="pg-readout" data-testid="anim-fps">
          page-measured: <strong>{mode === "off" ? "—" : `${fps} fps`}</strong>
        </output>
      </div>
      <div className="pg-canvas-stage">
        {/* Decorative: the number beside it is the accessible version. */}
        <canvas ref={canvasRef} className="pg-canvas" aria-hidden="true" />
      </div>
    </section>
  );
}
