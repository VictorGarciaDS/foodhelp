import { AnimatePresence, motion } from 'motion/react';
import { FluentProvider, createLightTheme, type BrandVariants } from '@fluentui/react-components';
import { HomeRegular } from '@fluentui/react-icons';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { FoodsPage } from './pages/FoodsPage';
import { HomePage } from './pages/HomePage';
import { PeoplePage } from './pages/PeoplePage';
import { RecipesPage } from './pages/RecipesPage';
import { ShoppingPage } from './pages/ShoppingPage';
import { WeekPage } from './pages/WeekPage';
import { sections } from './sections';

const brandRamp: BrandVariants = {
  10: '#F0F7F4', 20: '#DCEEE7', 30: '#B9DDD0', 40: '#8CC7B3', 50: '#5AAE94', 60: '#3A9379',
  70: '#1F6F5C', 80: '#1B6353', 90: '#185849', 100: '#144B3E', 110: '#113E34', 120: '#0E3429',
  130: '#0B2A21', 140: '#082019', 150: '#05170F', 160: '#031009',
};
// Letra más grande para personas mayores.
const theme = {
  ...createLightTheme(brandRamp),
  fontSizeBase200: '16px', fontSizeBase300: '18px', fontSizeBase400: '20px', fontSizeBase500: '24px', fontSizeBase600: '28px',
  lineHeightBase200: '22px', lineHeightBase300: '26px', lineHeightBase400: '28px', lineHeightBase500: '32px',
};

function Workspace() {
  const location = useLocation();
  const activeSection = sections.find((section) => location.pathname.startsWith(section.path));

  return (
    <FluentProvider theme={theme} className="app-provider">
      <div className="app-shell">
        <header className="topbar">
          <Link to="/" className="brand-lockup" aria-label="FoodHelp, ir al inicio">
            <span className="brand-mark"><HomeRegular /></span><span>FoodHelp</span>
          </Link>
        </header>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={location.pathname}
            className="route-view"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
          >
            <Routes location={location}>
              <Route path="/" element={<HomePage />} />
              <Route path="/semana" element={<WeekPage />} />
              <Route path="/recipes" element={<RecipesPage />} />
              <Route path="/foods" element={<FoodsPage />} />
              <Route path="/people" element={<PeoplePage />} />
              <Route path="/shopping" element={<ShoppingPage />} />
              <Route path="*" element={<HomePage />} />
            </Routes>
          </motion.div>
        </AnimatePresence>
        <nav className="bottom-nav" aria-label="Secciones">
          {sections.map((section) => {
            const active = section === activeSection;
            return (
              <Link key={section.path} to={section.path} className={`bottom-nav-item accent-${section.accent}${active ? ' is-active' : ''}`} aria-current={active ? 'page' : undefined}>
                {section.icon}<span>{section.label}</span>
              </Link>
            );
          })}
        </nav>
        <footer className="app-footer"><span>FoodHelp · información familiar pendiente de revisión</span><span>Sin datos precargados</span></footer>
      </div>
    </FluentProvider>
  );
}

export default function App() {
  return <BrowserRouter><Workspace /></BrowserRouter>;
}