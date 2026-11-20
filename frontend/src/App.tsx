import { Link, NavLink, Route, Routes } from 'react-router-dom'
import { useSocketConnected } from './lib/socket'
import AuctionDetails from './pages/AuctionDetails'
import AuctionList from './pages/AuctionList'
import CreateRfq from './pages/CreateRfq'

function LiveIndicator() {
  const connected = useSocketConnected()
  return (
    <span className="flex items-center gap-1.5 text-xs text-slate-500" title={connected ? 'Receiving live updates' : 'Reconnecting…'}>
      <span className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-slate-300'}`} />
      {connected ? 'Live' : 'Offline'}
    </span>
  )
}

const navCls = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-1.5 text-sm font-medium transition ${isActive ? 'bg-slate-100 text-slate-900' : 'text-slate-600 hover:text-slate-900'}`

export default function App() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-2 font-bold tracking-tight">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-sm text-white">R</span>
            <span className="hidden sm:inline">RFQ British Auctions</span>
          </Link>
          <nav className="flex gap-1">
            <NavLink to="/" end className={navCls}>
              Auctions
            </NavLink>
            <NavLink to="/rfqs/new" className={navCls}>
              New RFQ
            </NavLink>
          </nav>
          <div className="ml-auto">
            <LiveIndicator />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <Routes>
          <Route path="/" element={<AuctionList />} />
          <Route path="/rfqs/new" element={<CreateRfq />} />
          <Route path="/rfqs/:id" element={<AuctionDetails />} />
          <Route
            path="*"
            element={
              <p className="py-16 text-center text-slate-500">
                Page not found. <Link to="/" className="text-indigo-600 hover:underline">Back to auctions</Link>
              </p>
            }
          />
        </Routes>
      </main>
    </div>
  )
}
