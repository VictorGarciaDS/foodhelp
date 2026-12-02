import { Link } from 'react-router-dom';
import { sections } from '../sections';

export function HomePage() {
  return (
    <main className="home-page">
      <header className="home-hero">
        <span className="eyebrow">FOODHELP · ESPACIO FAMILIAR</span>
        <h1>¿Qué quieres hacer?</h1>
        <p>Toca una opción para empezar.</p>
      </header>
      <nav className="home-tiles" aria-label="Opciones principales">
        {sections.map((section) => (
          <Link key={section.path} to={section.path} className={`home-tile accent-${section.accent}`}>
            {section.image
              ? <img src={section.image} alt="" loading="lazy" className="home-tile-image" />
              : <span className="home-tile-icon" aria-hidden="true">{section.icon}</span>}
            <span className="home-tile-shape" aria-hidden="true">{section.shape}</span>
            <span className="home-tile-label">{section.label}</span>
          </Link>
        ))}
      </nav>
    </main>
  );
}
