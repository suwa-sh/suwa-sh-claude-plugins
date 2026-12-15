import type { Meta, StoryObj } from '@storybook/react-vite';
import { ReservationResult } from './ReservationResult';
import { sampleReserved } from '../../stories/sampleData';

const meta = {
  title: 'Domain/ReservationResult',
  component: ReservationResult,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: { reservation: sampleReserved },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: '42rem' }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ReservationResult>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const LongName: Story = {
  args: {
    reservation: {
      ...sampleReserved,
      equipmentName: '検証用の端末 (Android 14・画面 6.7 インチ・社内の検証用の設定済み) A',
      equipmentKind: '検証用の端末',
    },
  },
};
