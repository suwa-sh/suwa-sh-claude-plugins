import type { Meta, StoryObj } from '@storybook/react-vite';
import { Alert } from './Alert';

const meta = {
  title: 'UI/Alert',
  component: Alert,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: { title: 'お知らせ', children: '画面の知らせの文です。' },
} satisfies Meta<typeof Alert>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Success: Story = {
  args: { variant: 'success', title: '予約が成立しました', children: 'プロジェクターA を予約しました。' },
};
export const Warning: Story = {
  args: {
    variant: 'warning',
    title: '重なる予約があります',
    children: 'この備品は、指定した期間にほかの予約が入っています。',
  },
};
export const Destructive: Story = {
  args: {
    variant: 'destructive',
    title: '期間の指定が誤っています',
    children: '終了日は、開始日と同じ日か、開始日より後の日にしてください。',
  },
};
