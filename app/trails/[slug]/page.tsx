import { notFound } from "next/navigation";
import RouteMap from "../../../components/RouteMap";
import { getTrail, trails } from "../../../lib/trails";

export function generateStaticParams() {
  return trails.map(({ slug }) => ({ slug }));
}

export default async function TrailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const trail = getTrail(slug);
  if (!trail) notFound();
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const reviewed = trail.status === "published";

  return <main>
    <nav className="nav shell">
      <a className="brand" href={`${base}/`}><span className="brand-mark">M</span><span>MACEDONIA <b>TRAILS</b></span></a>
      <a className="text-link" href={`${base}/#explore`}>← All trails</a>
    </nav>
    <header className="trail-hero shell">
      <div>
        <p className="eyebrow"><span /> {trail.region || "Region pending"} · {trail.mountain || "Mountain pending"}</p>
        <h1>{trail.name}</h1>
        <p className="intro">{trail.description}</p>
        <div className="trail-badges">
          <span className={`level ${trail.physical_difficulty}`}>{trail.physical_difficulty.replaceAll("_", " ")} effort</span>
          <span className={`technical ${trail.technical_difficulty.toLowerCase()}`}>{trail.technical_difficulty} technical</span>
          <span>{trail.route_type_suggestion.replaceAll("_", " ")}</span>
        </div>
      </div>
      <RouteMap slugs={[trail.slug]} />
    </header>
    <section className="trail-content shell">
      <aside className="fact-panel">
        <h2>Route facts</h2>
        <dl>
          <div><dt>Distance</dt><dd>{trail.distance_km} km</dd></div>
          <div><dt>Ascent</dt><dd>{trail.elevationPending ? "Pending terrain repair" : `${trail.ascent_m} m`}</dd></div>
          <div><dt>Descent</dt><dd>{trail.elevationPending ? "Pending" : `${trail.descent_m} m`}</dd></div>
          <div><dt>Route type</dt><dd>{trail.route_type_suggestion.replaceAll("_", " ")}</dd></div>
        </dl>
        <a className="button download" href={`${base}/trails/${trail.slug}.gpx`} download>Download GPX ↓</a>
      </aside>
      <article className="review-copy">
        <p className="eyebrow"><span /> {reviewed ? "Reviewed trail" : "Human review draft"}</p>
        <Info title="Water" text={trail.water} />
        <Info title="Access" text={trail.access} />
        <Info title="Parking" text={trail.parking} />
        <Info title="Markings" text={trail.markings} />
        <div className="info-block"><h3>Hazards</h3><ul>{trail.hazards.map((hazard) => <li key={hazard}>{hazard}</li>)}</ul></div>
        {!reviewed && <div className="research-note"><strong>Research status</strong><p>{trail.review_notes}</p></div>}
        <div className="info-block sources">
          <h3>Trail-specific sources</h3>
          {trail.sources.length
            ? trail.sources.map((source) => <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.label} ↗</a>)
            : <p className="source-empty">No trail-specific source has been added yet.</p>}
        </div>
      </article>
    </section>
  </main>;
}

function Info({ title, text }: { title: string; text: string }) {
  return <div className="info-block"><h3>{title}</h3><p>{text}</p></div>;
}
