import { render } from 'preact'
import { BrowserRouter } from 'react-router'
import App from './App'
import './styles/base.css'
import { SidebarProvider } from './contexts/SidebarProvider'
import { ContentTypeProvider } from './contexts/ContentTypeProvider'
import { TitlePreferenceProvider } from './contexts/TitlePreferenceProvider'
import { LowEndModeProvider } from './contexts/LowEndModeProvider'
import { ThemeProvider } from './contexts/ThemeProvider'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TRPCProvider, trpcClient } from './lib/trpc'
import ProfileGate from './components/ProfileGate'
import { WatchAlongProvider } from './contexts/WatchAlongProvider'

try {
  window.history.scrollRestoration = 'manual'
} catch {
  // ignore
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      gcTime: 30 * 60 * 1000,
      refetchOnWindowFocus: false,
      refetchIntervalInBackground: false,
      retry: 1,
    },
  },
})

const root = document.getElementById('root')
const ready: Promise<void> = __DANGO_WEB__
  ? import('../../web/host').then((m) => m.bootWeb())
  : Promise.resolve()
if (root) {
  ready.then(() => render(
    <ProfileGate>
      <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
        <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
          <QueryClientProvider client={queryClient}>
            <SidebarProvider>
              <ContentTypeProvider>
                <TitlePreferenceProvider>
                  <LowEndModeProvider>
                    <ThemeProvider>
                      <WatchAlongProvider>
                        <App />
                      </WatchAlongProvider>
                    </ThemeProvider>
                  </LowEndModeProvider>
                </TitlePreferenceProvider>
              </ContentTypeProvider>
            </SidebarProvider>
          </QueryClientProvider>
        </TRPCProvider>
      </BrowserRouter>
    </ProfileGate>,
    root
  ), (err) => {
    root.textContent = `dango could not start: ${err instanceof Error ? err.message : String(err)}`
  })
}
