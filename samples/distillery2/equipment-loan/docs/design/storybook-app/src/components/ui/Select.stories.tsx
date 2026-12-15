import type { Meta, StoryObj } from '@storybook/react-vite';
import { Select } from './Select';

const meta = {
  title: 'UI/Select',
  component: Select,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: {
    label: '予約する社員',
    placeholder: '社員を選んでください',
    options: [
      { value: 'E001', label: '山田 太郎' },
      { value: 'E002', label: '佐藤 花子' },
    ],
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: '24rem' }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Grouped: Story = {
  args: {
    label: '備品',
    placeholder: '備品を選んでください',
    options: [],
    groups: [
      { label: 'プロジェクター', options: [{ value: 'P001', label: 'プロジェクターA' }] },
      {
        label: 'カメラ',
        options: [
          { value: 'C001', label: 'カメラA' },
          { value: 'C002', label: 'カメラB' },
        ],
      },
    ],
  },
};
export const WithError: Story = { args: { error: '社員を選んでください' } };
export const Disabled: Story = { args: { disabled: true } };
