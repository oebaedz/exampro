import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import AdminLayout from './components/AdminLayout';
import { SettingsProvider } from './lib/settingsContext';
import { ToastProvider } from './lib/toastContext';
import AdminAttemptDetailPage from './pages/AdminAttemptDetailPage';
import AdminMonitorPage from './pages/AdminMonitorPage';
import AdminParticipantsPage from './pages/AdminParticipantsPage';
import AdminQuestionsPage from './pages/AdminQuestionsPage';
import AdminRecapPage from './pages/AdminRecapPage';
import AdminSchedulePage from './pages/AdminSchedulePage';
import AdminSettingsPage from './pages/AdminSettingsPage';
import ExamResultPage from './pages/ExamResultPage';
import ExamRoomPage from './pages/ExamRoomPage';
import PublicSchedulePage from './pages/PublicSchedulePage';
import StudentPortalPage from './pages/StudentPortalPage';

export default function App() {
  return (
    <SettingsProvider>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<StudentPortalPage />} />
            <Route path="/jadwal" element={<PublicSchedulePage />} />
            <Route path="/ujian/:examId" element={<ExamRoomPage />} />
            <Route
              path="/ujian/:examId/hasil/:attemptId"
              element={<ExamResultPage />}
            />

            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<AdminMonitorPage />} />
              <Route path="peserta" element={<AdminParticipantsPage />} />
              <Route path="soal" element={<AdminQuestionsPage />} />
              <Route path="jadwal" element={<AdminSchedulePage />} />
              <Route path="rekap" element={<AdminRecapPage />} />
              <Route path="rekap/:attemptId" element={<AdminAttemptDetailPage />} />
              <Route path="pengaturan" element={<AdminSettingsPage />} />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </SettingsProvider>
  );
}
