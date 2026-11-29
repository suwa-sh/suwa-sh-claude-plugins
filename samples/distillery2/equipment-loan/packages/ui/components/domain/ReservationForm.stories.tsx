import type { Meta, StoryObj } from '@storybook/react-vite';
import { ReservationForm } from './ReservationForm';
import { sampleEmployees, sampleEquipment, sampleFilled } from '../../stories/sampleData';

const meta = {
  title: 'Domain/ReservationForm',
  component: ReservationForm,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: { employees: sampleEmployees, equipment: sampleEquipment },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: '42rem' }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ReservationForm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Filled: Story = { args: { defaultValues: sampleFilled } };
export const Loading: Story = { args: { employees: [], equipment: [], loading: true } };
export const Submitting: Story = { args: { defaultValues: sampleFilled, submitting: true } };
export const Overlap: Story = { args: { defaultValues: sampleFilled, errorCode: 'RESERVATION_OVERLAP' } };
export const InvalidPeriod: Story = {
  args: { defaultValues: { ...sampleFilled, startDate: '2026-12-05' }, errorCode: 'INVALID_PERIOD' },
};
export const SubmitError: Story = { args: { defaultValues: sampleFilled, errorCode: 'INTERNAL' } };
