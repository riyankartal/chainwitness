import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '@/lib/auth'
import { Layout } from '@/components/Layout'
import Login from '@/pages/Login'
import CommandCenter from '@/pages/CommandCenter'
import { InvestigationsList, NewInvestigation } from '@/pages/Investigations'
import { EvidenceVault, FlowPicker, ReportsPage } from '@/pages/Global'
import WorkspaceLayout from '@/pages/workspace/WorkspaceLayout'
import Overview from '@/pages/workspace/Overview'
import Transactions from '@/pages/workspace/Transactions'
import Flow from '@/pages/workspace/Flow'
import Evidence from '@/pages/workspace/Evidence'
import Report from '@/pages/workspace/Report'

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<Layout />}>
            <Route index element={<CommandCenter />} />
            <Route path="investigations" element={<InvestigationsList />} />
            <Route path="investigations/new" element={<NewInvestigation />} />
            <Route path="investigations/:id" element={<WorkspaceLayout />}>
              <Route index element={<Overview />} />
              <Route path="transactions" element={<Transactions />} />
              <Route path="flow" element={<Flow />} />
              <Route path="evidence" element={<Evidence />} />
              <Route path="report" element={<Report />} />
            </Route>
            <Route path="flow" element={<FlowPicker />} />
            <Route path="evidence" element={<EvidenceVault />} />
            <Route path="reports" element={<ReportsPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  )
}
