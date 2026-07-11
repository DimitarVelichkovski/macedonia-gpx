import RouteMap from "../components/RouteMap";
import TrailCatalog from "../components/TrailCatalog";
import { trails } from "../lib/trails";

export default function Home() {
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

  return <main>
    <nav className="nav shell"><a className="brand" href="#top"><span className="brand-mark">M</span><span>MACEDONIA <b>TRAILS</b></span></a><div className="nav-links"><a href="#explore">Explore</a><a href="#analyze">Analyze GPX</a><a href="#about">About</a></div><a className="button button-small" href={`${base}/submit`}>Submit a GPX ↗</a></nav>
    <section className="hero shell" id="top"><div className="hero-copy"><p className="eyebrow"><span /> Curated trails across North Macedonia</p><h1>Find your<br />way <em>higher.</em></h1><p className="intro">Verified route geometry, honest research notes, and the details you need before setting foot on the mountain.</p><div className="hero-actions"><a className="button" href="#explore">Explore all trails <span>→</span></a><a className="text-link" href="#analyze">Open your GPX <span>↗</span></a></div><dl className="stats"><div><dt>LIVE TRAILS</dt><dd>{trails.length}</dd></div><div><dt>TOTAL DISTANCE</dt><dd>{Math.round(trails.reduce((sum,t)=>sum+t.distance_km,0))} <small>km</small></dd></div><div><dt>REVIEW MODEL</dt><dd>Human</dd></div></dl></div><RouteMap slugs={trails.map((trail)=>trail.slug)} className="hero-map" /></section>
    <section className="explore shell" id="explore"><TrailCatalog trails={trails} /></section>
    <section className="analyze shell" id="analyze"><div><p className="eyebrow"><span /> Private by design</p><h2>Bring your own route.</h2><p>Local GPX analysis is the next module. Files will stay inside your browser and will never be uploaded.</p><div className="analyze-actions"><a className="button" href={`${base}/submit`}>Submit a GPX <span>→</span></a><a className="text-link" href={`${base}/submit`}>Send route for review <span>↗</span></a></div></div><div className="drop-zone"><strong>GPX analyzer coming next</strong><span>The publishing pipeline is already active.</span></div></section>
    <footer className="footer shell" id="about"><span>Built for Macedonia&apos;s mountains. Submission contact coming soon.</span><span>Planning aid only—always assess current conditions.</span></footer>
  </main>;
}
