import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { NotReadyPage } from './NotReadyPage';

afterEach(cleanup);

describe('NotReadyPage', () => {
  it('NotReadyPage_描いた場合_準備中の見出しを表示すること', () => {
    // Arrange: なし

    // Act
    render(<NotReadyPage />);

    // Assert
    expect(screen.getByRole('heading', { name: '準備中' })).toBeTruthy();
  });
});
