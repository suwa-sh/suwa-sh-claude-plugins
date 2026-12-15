import type { Preview } from '@storybook/react-vite';
import '../src/styles/globals.css';

const preview: Preview = {
  globalTypes: {
    theme: {
      description: '明暗',
      toolbar: {
        title: '明暗',
        items: [
          { value: 'light', title: '明るい' },
          { value: 'dark', title: '暗い' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: 'light' },
  decorators: [
    (Story, context) => {
      const theme = context.globals.theme || 'light';
      document.documentElement.setAttribute('data-portal', 'employee');
      document.documentElement.classList.toggle('dark', theme === 'dark');
      document.documentElement.classList.toggle('light', theme !== 'dark');
      document.documentElement.lang = 'ja';
      document.body.style.background = 'var(--background)';
      document.body.style.color = 'var(--foreground)';
      return <Story />;
    },
  ],
  parameters: {
    layout: 'fullscreen',
  },
};

export default preview;
