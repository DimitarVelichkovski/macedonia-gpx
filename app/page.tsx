import RouteMap from "../components/RouteMap";
import TrailCatalog from "../components/TrailCatalog";
import { trails } from "../lib/trails";

export default function Home() {
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const totalDistance = Math.round(trails.reduce((sum, trail) => sum + trail.distance_km, 0));

  return <main>
    <nav className="nav shell">
      <a className="brand" href="#top"><span className="brand-mark">M</span><span>MACEDONIA <b>TRAILS</b></span></a>
      <div className="nav-links"><a href="#explore">Explore</a><a href="#about">About</a></div>
      <a className="button button-small" href={`${base}/submit/`}>Submit a GPX ↗</a>
    </nav>
    <section className="hero shell" id="top">
      <div className="hero-copy">
        <p className="eyebrow"><span /> Curated trails across North Macedonia</p>
        <h1>Find your<br />way <em>higher.</em></h1>
        <p className="intro">Compare distances, check elevation gain and download free GPX tracks for your next hike.</p>
        <div className="hero-actions"><a className="button" href="#explore">Explore all trails <span>→</span></a><a className="text-link" href={`${base}/submit/`}>Submit a GPX <span>↗</span></a></div>
        <dl className="stats">
          <div><dt>ROUTES</dt><dd>{trails.length}</dd></div>
          <div><dt>TOTAL DISTANCE</dt><dd>{totalDistance} <small>km</small></dd></div>
        </dl>
      </div>
      <RouteMap overviewCount={trails.filter((trail) => trail.status === "published").length} className="hero-map" />
    </section>
    <section className="explore shell" id="explore">
      {trails.length ? <TrailCatalog trails={trails} /> : <>
        <h2>No trails available yet.</h2>
        <a className="text-link" href={`${base}/submit/`}>Submit a trail for review →</a>
      </>}
    </section>
    <footer className="footer shell" id="about"><span>Built for Macedonia&apos;s mountains.</span><span>Planning aid only—always assess current conditions.</span></footer>
  </main>;
}
