import { useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Button } from './components/Field';
import { api, ApiError, errorMessage } from './lib/api';
import type { Guild, User } from './lib/types';
import Login from './pages/Login';
import Settings from './pages/Settings';
import Moderation from './pages/Moderation';
import Leaderboard from './pages/Leaderboard';
import Analytics from './pages/Analytics';
import EmbedBuilder from './pages/EmbedBuilder';
import Tickets from './pages/Tickets';
import Announcements from './pages/Announcements';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [guilds, setGuilds] = useState<Guild[]>([]);
  const [selectedGuildId, setSelectedGuildId] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const navigate = useNavigate();

  async function load() {
    setLoading(true);
    setLoadError('');
    try {
      setUser(await api<User>('/api/auth/me'));
      const serverList = await api<Guild[]>('/api/guilds');
      setGuilds(serverList);
      setSelectedGuildId((current) => current ?? serverList[0]?.id);
    } catch (error) {
      // Only a 401 means signed out; rate limits and outages can be retried.
      if (error instanceof ApiError && error.status === 401) setUser(null);
      else setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const selectedGuild = useMemo(() => guilds.find((guild) => guild.id === selectedGuildId), [guilds, selectedGuildId]);

  function selectGuild(guildId: string) {
    setSelectedGuildId(guildId);
    navigate('/dashboard/settings');
  }

  function handleLogout() {
    setUser(null);
    setGuilds([]);
    setSelectedGuildId(undefined);
    navigate('/');
  }

  if (loading) return <div className="grid min-h-screen place-items-center text-white">Loading dashboard...</div>;

  if (loadError) {
    return (
      <div className="grid min-h-screen place-items-center px-4 text-center text-white">
        <div className="space-y-4">
          <p role="alert">Could not load the dashboard. {loadError}</p>
          <Button onClick={() => void load()}>Try again</Button>
        </div>
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/" element={user ? <Navigate to="/dashboard/settings" replace /> : <Login />} />
      <Route
        path="/dashboard"
        element={
          user ? (
            <Layout user={user} guilds={guilds} selectedGuildId={selectedGuildId} onSelectGuild={selectGuild} onLogout={handleLogout} />
          ) : <Navigate to="/" replace />
        }
      >
        <Route index element={<Navigate to="settings" replace />} />
        <Route path="settings" element={<Settings guild={selectedGuild} />} />
        <Route path="moderation" element={<Moderation guild={selectedGuild} />} />
        <Route path="leaderboard" element={<Leaderboard guild={selectedGuild} />} />
        <Route path="tickets" element={<Tickets guild={selectedGuild} />} />
        <Route path="announcements" element={<Announcements guild={selectedGuild} />} />
        <Route path="analytics" element={<Analytics guild={selectedGuild} />} />
        <Route path="embed-builder" element={<EmbedBuilder guild={selectedGuild} />} />
      </Route>
    </Routes>
  );
}
