import type { Meta, StoryObj } from '@storybook/react-vite';
import { Badge } from './Badge';
import { Card } from './Card';

const meta = {
  title: 'UI/Card',
  component: Card,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: { title: '備品の貸出を予約する', children: <p className="m-0">カードの中身です。</p> },
} satisfies Meta<typeof Card>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithAside: Story = {
  args: { title: '予約が成立しました', aside: <Badge variant="success">予約済み</Badge> },
};
export const Hoverable: Story = { args: { hoverable: true } };
