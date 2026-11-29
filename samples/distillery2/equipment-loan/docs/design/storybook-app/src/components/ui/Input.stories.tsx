import type { Meta, StoryObj } from '@storybook/react-vite';
import { Input } from './Input';

const meta = {
  title: 'UI/Input',
  component: Input,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: { label: '開始日', type: 'date' },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: '20rem' }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Input>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Filled: Story = { args: { defaultValue: '2026-12-01' } };
export const WithHint: Story = { args: { hint: '開始日と終了日の両方を含みます' } };
export const WithError: Story = {
  args: { label: '終了日', defaultValue: '2026-11-30', error: '終了日は開始日と同じ日か、後の日にしてください' },
};
export const Disabled: Story = { args: { disabled: true } };
