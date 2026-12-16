/// <reference types="vite/client" />
import './styles.css';
import './studio.css';
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {SetupPage} from './Connections';
import {LiveStudio} from './LiveStudio';
import App from './App';

const params=new URLSearchParams(location.search);
const fixture=import.meta.env.MODE==='settings-test'&&['127.0.0.1','localhost'].includes(location.hostname)&&params.has('legacy');
createRoot(document.getElementById('root')!).render(
  <StrictMode>{params.has('setup')?<SetupPage/>:fixture?<App/>:<LiveStudio/>}</StrictMode>,
);
