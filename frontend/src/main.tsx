import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PublicPage, Login, AdminShell } from './pages';
import './style.css';
const client=new QueryClient({defaultOptions:{queries:{retry:1,refetchOnWindowFocus:true,staleTime:10000}}});
createRoot(document.getElementById('root')!).render(<React.StrictMode><QueryClientProvider client={client}><BrowserRouter><Routes>
  <Route path="/" element={<PublicPage/>}/>
  <Route path="/login" element={<Login/>}/>
  <Route path="/admin/*" element={<AdminShell/>}/>
  <Route path="*" element={<Navigate to="/"/>}/>
</Routes></BrowserRouter></QueryClientProvider></React.StrictMode>);
