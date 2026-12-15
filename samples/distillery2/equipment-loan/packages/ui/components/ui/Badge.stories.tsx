import type { Meta, StoryObj } from '@storybook/react-vite';
import { Badge } from './Badge';

const meta = {
  title: 'UI/Badge',
  component: Badge,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: { children: '予約済み' },
} satisfies Meta<typeof Badge>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Variants: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      <Badge>標準</Badge>
      <Badge variant="success">予約済み</Badge>
      <Badge variant="warning">注意</Badge>
      <Badge variant="destructive">誤り</Badge>
      <Badge variant="info">お知らせ</Badge>
      <Badge variant="outline">枠だけ</Badge>
    </div>
  ),
};
