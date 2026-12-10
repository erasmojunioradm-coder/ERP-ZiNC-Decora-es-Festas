import {describe, expect, it} from 'vitest';
import {
  filterMenuForPermissions,
  filterMenuForProfile,
  getPrimaryNavigationForPermissions,
  getPrimaryNavigationForProfile,
  MENU_GROUPS,
  MENU_REGISTRY,
  ROLE_TOURS,
  searchMenuRegistry,
} from '../config/menu-registry.js';

describe('@zinc/web - menu-registry e navegação exclusiva da Loja', () => {
  it('possui no máximo 8 itens principais no menu lateral com ícones exclusivos', () => {
    expect(MENU_GROUPS.length).toBeLessThanOrEqual(8);
    expect(MENU_GROUPS.map((g) => g.label)).toEqual([
      'Início',
      'Caixa PDV',
      'Clientes e Comercial',
      'Acervo e Estoque',
      'Operação',
      'Financeiro',
      'Agenda e Relatórios',
      'Administração',
    ]);

    const groupIcons = new Set(MENU_GROUPS.map((g) => g.icon));
    expect(groupIcons.size).toBe(MENU_GROUPS.length);

    const groupRoutes = new Set(MENU_GROUPS.map((g) => g.route));
    expect(groupRoutes.size).toBe(MENU_GROUPS.length);
  });

  it('possui IDs e rotas únicos para todas as abas e telas', () => {
    const ids = new Set(MENU_REGISTRY.map((m) => m.id));
    const routes = new Set(MENU_REGISTRY.map((m) => m.route));
    expect(ids.size).toBe(MENU_REGISTRY.length);
    expect(routes.size).toBe(MENU_REGISTRY.length);
  });

  it('inclui as rotas essenciais (Início, Onde fica, Design System, Indicadores e PDV)', () => {
    const routes = MENU_REGISTRY.map((m) => m.route);
    expect(routes).toContain('/');
    expect(routes).toContain('/ajuda/onde-fica');
    expect(routes).toContain('/design-system');
    expect(routes).toContain('/relatorios/painel');
    expect(routes).toContain('/pdv');
  });

  it('agrupa somente em grupos válidos e sem referências proibidas', () => {
    const validGroupIds = new Set(MENU_GROUPS.map((g) => g.id));
    for (const item of MENU_REGISTRY) {
      expect(validGroupIds.has(item.group)).toBe(true);
      expect(item.tabLabel.trim().length).toBeGreaterThan(1);
      expect(item.description.trim().length).toBeGreaterThan(10);
      expect(item.keywords.length).toBeGreaterThan(0);

      const text = `${item.label} ${item.description} ${item.keywords.join(' ')}`.toLowerCase();
      expect(text).not.toContain('multiempresa');
      expect(text).not.toContain('buffet');
      expect(text).not.toContain('cardápio');
      expect(text).not.toContain('garçom');
    }
  });

  it('filtra menu lateral (<= 8 itens) e abas por permissões reais e perfil', () => {
    const donoSidebar = getPrimaryNavigationForPermissions([], true);
    const caixaSidebar = getPrimaryNavigationForPermissions(
      ['dashboard:view', 'pos:operate', 'customers:view'],
      false,
    );

    expect(donoSidebar.length).toBe(8);
    expect(caixaSidebar.length).toBe(3);

    const donoMenus = filterMenuForPermissions([], true);
    const caixaMenus = filterMenuForPermissions(['dashboard:view', 'pos:operate'], false);

    expect(donoMenus.length).toBe(MENU_REGISTRY.length);
    expect(caixaMenus.some((m) => m.id === 'pdv-caixa')).toBe(true);
    expect(caixaMenus.some((m) => m.id === 'dados-empresa')).toBe(false);

    const legacyCaixa = filterMenuForProfile('caixa');
    expect(legacyCaixa.some((m) => m.id === 'pdv-caixa')).toBe(true);
    expect(getPrimaryNavigationForProfile('dono').length).toBe(8);

    const searchBaloes = searchMenuRegistry('balões');
    expect(searchBaloes.some((m) => m.id === 'encomendas')).toBe(true);
    expect(searchBaloes.some((m) => m.id === 'produtos-venda')).toBe(true);

    const searchDesignSystem = searchMenuRegistry('design system');
    expect(searchDesignSystem.some((m) => m.id === 'design-system')).toBe(true);

    for (const tour of ROLE_TOURS) {
      for (const menuId of tour.recommendedMenuIds) {
        expect(MENU_REGISTRY.some((m) => m.id === menuId)).toBe(true);
      }
    }
  });
});
