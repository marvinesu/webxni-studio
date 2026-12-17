/// <reference types="vite/client" />
import './styles.css';
import './studio.css';
import {lazy,StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {LiveStudio,Panel} from './LiveStudio';

const SetupPage=lazy(()=>import('./Connections').then(({SetupPage})=>({default:SetupPage})));
const App=import.meta.env.MODE==='settings-test'?lazy(()=>import('./App')):null;

const params=new URLSearchParams(location.search);
const fixture=import.meta.env.MODE==='settings-test'&&['127.0.0.1','localhost'].includes(location.hostname)&&params.has('legacy');
createRoot(document.getElementById('root')!).render(
  <StrictMode><Panel>{params.has('setup')?<SetupPage/>:fixture&&App?<App/>:<LiveStudio/>}</Panel></StrictMode>,
);
