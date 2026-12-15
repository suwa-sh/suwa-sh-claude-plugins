import type { EmployeeOption, EquipmentOption, ReservedReservation } from '../components/domain/types';

export const sampleEmployees: EmployeeOption[] = [
  { id: 'E001', name: '山田 太郎' },
  { id: 'E002', name: '佐藤 花子' },
  { id: 'E003', name: '鈴木 一郎' },
];

export const sampleEquipment: EquipmentOption[] = [
  { id: 'P001', name: 'プロジェクターA', kind: 'プロジェクター' },
  { id: 'P002', name: 'プロジェクターB', kind: 'プロジェクター' },
  { id: 'D001', name: '検証用の端末A', kind: '検証用の端末' },
  { id: 'C001', name: 'カメラA', kind: 'カメラ' },
  { id: 'C002', name: 'カメラB', kind: 'カメラ' },
];

export const sampleFilled = {
  employeeId: 'E001',
  equipmentId: 'P001',
  startDate: '2026-12-01',
  endDate: '2026-12-03',
};

export const sampleReserved: ReservedReservation = {
  equipmentName: 'プロジェクターA',
  equipmentKind: 'プロジェクター',
  employeeName: '山田 太郎',
  startDate: '2026-12-01',
  endDate: '2026-12-03',
  status: 'reserved',
};
