// 应用入口：路由 + 主题 + 全局 Toast + 管理后台鉴权边界
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { ThemeProvider } from '@/components/theme-provider'
import { AuthProvider } from '@/components/auth-provider'
import { Toaster } from '@/components/ui/sonner'
import { HomePage } from '@/pages/home'
import { ProjectListPage } from '@/pages/admin'
import { ProjectDetailPage } from '@/pages/project-detail'
import { SettingsPage } from '@/pages/settings'
import { NotFoundPage } from '@/pages/not-found'

function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route element={<AuthProvider />}>
            <Route path="/admin" element={<ProjectListPage />} />
            <Route path="/admin/p/:projectId" element={<ProjectDetailPage />} />
            <Route path="/admin/settings" element={<SettingsPage />} />
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </BrowserRouter>
      <Toaster richColors position="top-right" />
    </ThemeProvider>
  )
}

export default App
