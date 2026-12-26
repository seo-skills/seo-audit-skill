/** Carries out what the desktop app's menu asks of the window. The Find items are the find bar's own. */

import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { getAPI } from '../lib/ipc-client.js';

export function MenuCommands() {
  const navigate = useNavigate();
  useEffect(
    () =>
      getAPI()?.onMenuCommand((command) => {
        if (command === 'new-audit') navigate('/run');
        else if (command === 'history') navigate('/');
        else if (command === 'back') navigate(-1);
        else if (command === 'forward') navigate(1);
      }),
    [navigate]
  );
  return null;
}
