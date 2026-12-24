import React from 'react';
import { Header } from './components/layout/Header';
import { Sidebar, NavModule } from './components/layout/Sidebar';
import { AIChatDrawer } from './components/common/AIChatDrawer';
import { GradeLevel, Worksheet, GameItem } from './types';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { LessonMaterialProvider } from './contexts/LessonMaterialContext';

// Core Focused Modules
import { DashboardModule } from './components/modules/DashboardModule';
import { CurriculumModule } from './components/modules/CurriculumModule';
import { GameWorkshopModule } from './components/modules/GameWorkshopModule';
import { WorksheetModule } from './components/modules/WorksheetModule';
import { LibraryModule } from './components/modules/LibraryModule';
import { SettingsModule } from './components/modules/SettingsModule';
import { StudentWorksheetPortal } from './components/student/StudentWorksheetPortal';
import { StudentGamePortal } from './components/student/StudentGamePortal';

import {
  Bot,
  ShieldCheck,
  LogIn,
  AlertTriangle,
  Loader2,
  GraduationCap,
} from 'lucide-react';
import { CURRICULUM_LESSONS } from './data/curriculumData';
import {
  loadTeacherSelection,
  saveTeacherSelection,
} from './utils/materialSync';

const DEFAULT_SELECTION = {
  currentModule: 'dashboard' as NavModule,
  currentGrade: 'Lớp 3' as GradeLevel,
  currentLesson: 'Bài 5. Sử dụng bàn phím',
};

function AppContent() {
  const {
    user,
    loading: authLoading,
    isAuthorizedTeacher,
    authError,
    rememberMe,
    setRememberMe,
    signInWithGoogle,
    signOutTeacher,
    clearAuthError,
  } = useAuth();

  const initialSelection = React.useMemo(
    () => loadTeacherSelection(CURRICULUM_LESSONS, DEFAULT_SELECTION),
    []
  );

  const [currentModule, setCurrentModule] = React.useState<NavModule>(initialSelection.currentModule);
  const [currentGrade, setCurrentGrade] = React.useState<GradeLevel>(initialSelection.currentGrade);
  const [currentLesson, setCurrentLesson] = React.useState<string>(initialSelection.currentLesson);
  const [collapsed, setCollapsed] = React.useState(false);
  const [isChatOpen, setIsChatOpen] = React.useState(false);
  const [signingIn, setSigningIn] = React.useState(false);

  // Student Worksheet Portal Mode
  const [studentWorksheet, setStudentWorksheet] = React.useState<Worksheet | null>(null);
  const [isStudentWorksheetMode, setIsStudentWorksheetMode] = React.useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    return (
      params.get('mode') === 'student' ||
      params.get('student') === 'true' ||
      !!params.get('wsId') ||
      !!params.get('code')
    );
  });

  // Student Game Portal Mode
  const [studentGame, setStudentGame] = React.useState<GameItem | null>(null);
  const [isStudentGameMode, setIsStudentGameMode] = React.useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('mode') === 'game' || !!params.get('pin') || !!params.get('gameId');
  });

  // Track whether portal was launched by teacher preview (vs direct student deep-link)
  const [isTeacherGamePreview, setIsTeacherGamePreview] = React.useState(false);
  const [isTeacherWorksheetPreview, setIsTeacherWorksheetPreview] = React.useState(false);

  // Persist teacher selection across module switches and page reloads
  React.useEffect(() => {
    saveTeacherSelection({
      currentModule,
      currentGrade,
      currentLesson,
    });
  }, [currentModule, currentGrade, currentLesson]);

  // Atomic grade + lesson update (prevents intermediate reset to Bài 1 during material sync)
  const handleGradeAndLessonChange = React.useCallback(
    (newGrade: GradeLevel, newLesson: string) => {
      setCurrentGrade(newGrade);
      setCurrentLesson(newLesson);
    },
    []
  );

  // When grade changes manually, keep current lesson only if it belongs to newGrade; otherwise pick first lesson
  const handleGradeChange = React.useCallback(
    (newGrade: GradeLevel) => {
      setCurrentGrade(newGrade);
      const belongsToNewGrade = CURRICULUM_LESSONS.some(
        (l) => l.grade === newGrade && l.fullDisplayTitle === currentLesson
      );
      if (!belongsToNewGrade) {
        const firstLesson = CURRICULUM_LESSONS.find((l) => l.grade === newGrade);
        if (firstLesson) {
          setCurrentLesson(firstLesson.fullDisplayTitle);
        }
      }
    },
    [currentLesson]
  );

  const handleTeacherSignIn = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle(rememberMe);
    } finally {
      setSigningIn(false);
    }
  };

  const handleExitStudentPortal = (targetModule?: NavModule) => {
    setIsStudentGameMode(false);
    setIsStudentWorksheetMode(false);
    setIsTeacherGamePreview(false);
    setIsTeacherWorksheetPreview(false);
    if (targetModule) {
      setCurrentModule(targetModule);
    }
    const url = new URL(window.location.href);
    ['mode', 'student', 'wsId', 'code', 'pin', 'gameId'].forEach((k) => url.searchParams.delete(k));
    window.history.pushState({}, '', url.pathname + (url.search ? url.search : ''));
  };

  const canReturnAsGameTeacher = isTeacherGamePreview || Boolean(user && isAuthorizedTeacher);
  const canReturnAsWorksheetTeacher =
    isTeacherWorksheetPreview || Boolean(user && isAuthorizedTeacher);

  // 1. Direct Student Game Portal (Deep link ?mode=game or ?pin=..., no Google login required)
  if (isStudentGameMode) {
    return (
      <StudentGamePortal
        initialGame={studentGame}
        isTeacherPreview={canReturnAsGameTeacher}
        onBackToTeacher={() => handleExitStudentPortal('games')}
        onGoToTeacherHome={() => handleExitStudentPortal('dashboard')}
        onSwitchToWorksheets={() => {
          setIsStudentGameMode(false);
          setIsTeacherGamePreview(false);
          setStudentGame(null);
          setStudentWorksheet(null);
          setIsStudentWorksheetMode(true);
          const url = new URL(window.location.href);
          ['pin', 'gameId', 'code', 'wsId', 'student'].forEach((k) => url.searchParams.delete(k));
          url.searchParams.set('mode', 'student');
          window.history.replaceState({}, '', url.pathname + url.search);
        }}
      />
    );
  }

  // 2. Direct Student Worksheet Portal (Deep link ?mode=student, ?wsId=..., ?code=..., no Google login required)
  if (isStudentWorksheetMode) {
    return (
      <StudentWorksheetPortal
        worksheet={studentWorksheet}
        isTeacherPreview={canReturnAsWorksheetTeacher}
        onBackToTeacher={() => handleExitStudentPortal('worksheet')}
        onGoToTeacherHome={() => handleExitStudentPortal('dashboard')}
        onSwitchToGames={() => {
          setIsStudentWorksheetMode(false);
          setIsTeacherWorksheetPreview(false);
          setStudentWorksheet(null);
          setStudentGame(null);
          setIsStudentGameMode(true);
          const url = new URL(window.location.href);
          ['pin', 'gameId', 'code', 'wsId', 'student'].forEach((k) => url.searchParams.delete(k));
          url.searchParams.set('mode', 'game');
          window.history.replaceState({}, '', url.pathname + url.search);
        }}
      />
    );
  }

  // 3. Loading auth session
  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 font-sans text-slate-700 gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
        <p className="text-sm font-bold">Đang kiểm tra trạng thái xác thực...</p>
      </div>
    );
  }

  // 4. Minimal single-teacher authentication screen (no welcome screen or role chooser)
  if (!user || !isAuthorizedTeacher) {
    return (
      <div className="min-h-screen bg-linear-to-br from-sky-50 via-teal-50 to-indigo-50 flex flex-col items-center justify-center p-4 sm:p-6 font-sans">
        <div className="max-w-md w-full bg-white rounded-3xl border border-indigo-100 shadow-xl p-6 sm:p-8 space-y-5">
          {/* School Branding */}
          <div className="text-center space-y-2.5">
            <div className="w-16 h-16 mx-auto rounded-full bg-white shadow-md border-2 border-teal-500 p-1 flex items-center justify-center">
              <img
                src="/assets/logo-lac-long-quan.png"
                alt="Logo Trường Tiểu học Lạc Long Quân"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-teal-50 text-teal-800 text-[10px] font-black uppercase tracking-wider border border-teal-200">
              <GraduationCap className="w-3.5 h-3.5" />
              <span>Trường Tiểu học Lạc Long Quân</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              TRỢ LÝ GIÁO VIÊN TIN HỌC
            </h1>
            <p className="text-xs text-slate-500 leading-relaxed">
              Đăng nhập bằng tài khoản Google giáo viên chủ sở hữu để quản lý bài học, trò chơi, phiếu học tập và kết quả.
            </p>
          </div>

          {authError && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 font-semibold flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-black text-rose-950">Không thể đăng nhập</p>
                  <p className="mt-0.5">{authError}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={clearAuthError}
                className="text-[11px] font-bold text-rose-700 hover:underline shrink-0 cursor-pointer"
              >
                Đóng
              </button>
            </div>
          )}

          <div className="space-y-3">
            <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-indigo-50/60 border border-indigo-100 cursor-pointer select-none hover:bg-indigo-50 transition-colors">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0"
              />
              <span className="text-xs leading-snug">
                <span className="block font-bold text-slate-800">
                  Ghi nhớ đăng nhập trên thiết bị này
                </span>
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  {rememberMe
                    ? 'Tự động vào thẳng trang chủ khi mở lại ứng dụng.'
                    : 'Máy tính dùng chung: tự đăng xuất khi đóng trình duyệt.'}
                </span>
              </span>
            </label>

            <button
              type="button"
              onClick={handleTeacherSignIn}
              disabled={signingIn}
              className="w-full py-3.5 px-4 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-black text-xs sm:text-sm shadow-md shadow-indigo-200 transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              {signingIn ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang mở cửa sổ Google...</span>
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  <span>Đăng nhập bằng Google</span>
                </>
              )}
            </button>

            <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500 pt-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>Bảo mật bởi Firebase Authentication</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <LessonMaterialProvider currentGrade={currentGrade} currentLesson={currentLesson}>
      <div className="min-h-screen bg-slate-50 flex flex-col text-slate-800 font-sans antialiased selection:bg-indigo-100 selection:text-indigo-800">
        {/* Top Header */}
        <Header
          currentGrade={currentGrade}
          onGradeChange={handleGradeChange}
          currentLesson={currentLesson}
          onSelectModule={(mod) => setCurrentModule(mod)}
          onToggleChat={() => setIsChatOpen(!isChatOpen)}
          isChatOpen={isChatOpen}
          teacherEmail={user?.email || undefined}
          onSignOut={signOutTeacher}
        />

        {/* Main Body Area: Sidebar + Active Module */}
        <div className="flex-1 flex overflow-hidden">
          {/* Sidebar */}
          <Sidebar
            currentModule={currentModule}
            onSelectModule={(mod) => setCurrentModule(mod)}
            collapsed={collapsed}
            onToggleCollapse={() => setCollapsed(!collapsed)}
          />

          {/* Content Viewport */}
          <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 pb-24">
          {currentModule === 'dashboard' && (
            <DashboardModule
              onSelectModule={(mod) => setCurrentModule(mod)}
              currentGrade={currentGrade}
              currentLesson={currentLesson}
            />
          )}

          {currentModule === 'games' && (
            <GameWorkshopModule
              currentGrade={currentGrade}
              currentLesson={currentLesson}
              onLessonChange={setCurrentLesson}
              onGradeChange={handleGradeChange}
              onGradeAndLessonChange={handleGradeAndLessonChange}
              onOpenStudentGame={(g) => {
                setStudentGame(g);
                setIsTeacherGamePreview(true);
                setIsStudentGameMode(true);
              }}
              onGoHome={() => setCurrentModule('dashboard')}
              onOpenLibrary={() => setCurrentModule('library')}
            />
          )}

          {currentModule === 'worksheet' && (
            <WorksheetModule
              currentGrade={currentGrade}
              currentLesson={currentLesson}
              onLessonChange={setCurrentLesson}
              onGradeChange={handleGradeChange}
              onGradeAndLessonChange={handleGradeAndLessonChange}
              onOpenStudentPortal={(ws) => {
                setStudentWorksheet(ws);
                setIsTeacherWorksheetPreview(true);
                setIsStudentWorksheetMode(true);
              }}
              onOpenLibrary={() => setCurrentModule('library')}
            />
          )}

          {currentModule === 'library' && (
            <LibraryModule
              currentGrade={currentGrade}
              currentLesson={currentLesson}
              onUseMaterialInModule={(grade, lessonTitle, targetModule) => {
                handleGradeAndLessonChange(grade, lessonTitle);
                setCurrentModule(targetModule);
              }}
            />
          )}

          {currentModule === 'curriculum' && (
            <CurriculumModule
              currentGrade={currentGrade}
              onGradeChange={handleGradeChange}
              onSelectLessonForAction={(lesson, targetModule) => {
                handleGradeAndLessonChange(lesson.grade, lesson.fullDisplayTitle);
                setCurrentModule(targetModule);
              }}
            />
          )}

          {currentModule === 'settings' && (
            <SettingsModule
              currentGrade={currentGrade}
              onGradeChange={handleGradeChange}
              teacherEmail={user?.email || undefined}
              rememberMe={rememberMe}
              onSignOut={signOutTeacher}
            />
          )}
        </main>
      </div>

      {/* Floating 🤖 AI Assistant Button at bottom right */}
      {!isChatOpen && (
        <button
          onClick={() => setIsChatOpen(true)}
          className="fixed bottom-6 right-6 z-40 p-3.5 rounded-full bg-linear-to-r from-emerald-600 via-teal-600 to-indigo-600 text-white shadow-xl shadow-teal-300 hover:scale-110 active:scale-95 transition-all flex items-center gap-2 font-black text-xs cursor-pointer group no-print"
          title="Mở Trợ lý Tin học AI"
        >
          <Bot className="w-6 h-6 animate-pulse" />
          <span className="hidden sm:inline-block pr-1 font-bold">Trợ Lý AI</span>
        </button>
      )}

      {/* Floating Interactive AI Assistant Drawer */}
      <AIChatDrawer
        isOpen={isChatOpen}
        onClose={() => setIsChatOpen(false)}
        grade={currentGrade}
        lessonTitle={currentLesson}
      />
      </div>
    </LessonMaterialProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
