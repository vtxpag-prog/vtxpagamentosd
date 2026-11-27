import { useState } from 'react';
import { Navbar } from './components/Navbar';
import { HeroSection } from './components/HeroSection';
import { AboutVortexSection } from './components/AboutVortexSection';
import { VtxMaisSection } from './components/VtxMaisSection';
import { HowItWorksSection } from './components/HowItWorksSection';
import { PaymentMethodsSection } from './components/PaymentMethodsSection';
import { FaqContactSection } from './components/FaqContactSection';
import { Footer } from './components/Footer';
import { ClientPortalFlow } from './components/ClientPortalFlow';
import { AdminPanel } from './components/AdminPanel';

export default function App() {
  const [activeView, setActiveView] = useState<'landing' | 'cliente' | 'admin'>(
    'landing'
  );

  const handleOpenAccess = (target: 'cliente' | 'admin') => {
    setActiveView(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (activeView === 'cliente') {
    return <ClientPortalFlow onBackToHome={() => setActiveView('landing')} />;
  }

  if (activeView === 'admin') {
    return <AdminPanel onBackToHome={() => setActiveView('landing')} />;
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Navbar onOpenAccessModal={handleOpenAccess} />

      <main className="flex-1">
        <HeroSection onOpenAccessModal={handleOpenAccess} />
        <AboutVortexSection />
        <VtxMaisSection onOpenAccessModal={handleOpenAccess} />
        <HowItWorksSection onOpenAccessModal={handleOpenAccess} />
        <PaymentMethodsSection />
        <FaqContactSection />
      </main>

      <Footer onOpenAccessModal={handleOpenAccess} />
    </div>
  );
}
