import {isValidCNPJ, isValidCPF} from '@zinc/shared';
import {Search} from 'lucide-react';
import {useState} from 'react';
import {FormField} from '../ui/index.js';
import {LogoUploaderCropper} from './LogoUploaderCropper.js';

export interface CompanyFormData {
  legalName: string;
  tradeName: string;
  cnpj: string;
  stateRegistration: string;
  municipalRegistration: string;
  taxRegime: string;
  cnae: string;
  zipCode: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  phone: string;
  whatsapp: string;
  email: string;
  website: string;
  instagram: string;
  logoDataUrl: string | null;
  legalRepName: string;
  legalRepCpf: string;
  legalRepRole: string;
  openingHours: string;
  pixKeyType: string;
  pixKey: string;
  pixReceiverName: string;
  pixCity: string;
  bankDetails: string;
  receiptFooterText: string;
  rentalContractDefaultText: string;
  orderContractDefaultText: string;
}

export const EMPTY_COMPANY_FORM: CompanyFormData = {
  legalName: '',
  tradeName: 'ZiNC Decorações & Festas',
  cnpj: '',
  stateRegistration: '',
  municipalRegistration: '',
  taxRegime: 'SIMPLES_NACIONAL',
  cnae: '',
  zipCode: '',
  street: '',
  number: '',
  complement: '',
  neighborhood: '',
  city: '',
  state: '',
  phone: '',
  whatsapp: '',
  email: '',
  website: '',
  instagram: '',
  logoDataUrl: null,
  legalRepName: '',
  legalRepCpf: '',
  legalRepRole: 'Proprietário(a)',
  openingHours: 'Seg a Sáb · 09h às 18h',
  pixKeyType: 'CNPJ',
  pixKey: '',
  pixReceiverName: '',
  pixCity: '',
  bankDetails: '',
  receiptFooterText: 'Obrigado por escolher a ZiNC Decorações & Festas!',
  rentalContractDefaultText:
    'As peças alugadas devem ser devolvidas na data combinada, limpas e em perfeitas condições de conservação.',
  orderContractDefaultText:
    'Encomendas personalizadas iniciam produção após confirmação do sinal acordado.',
};

const inputCls =
  'min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white';

export function CompanyFormFields({
  value,
  onChange,
}: {
  value: CompanyFormData;
  onChange: (next: CompanyFormData) => void;
}) {
  const [cepLoading, setCepLoading] = useState(false);
  const [cepNotice, setCepNotice] = useState<string | null>(null);

  const setField = <K extends keyof CompanyFormData>(key: K, fieldVal: CompanyFormData[K]) => {
    onChange({...value, [key]: fieldVal});
  };

  const handleLookupCep = async () => {
    const digits = value.zipCode.replace(/\D/g, '');
    if (digits.length !== 8) {
      setCepNotice('Informe os 8 números do CEP ou preencha o endereço manualmente.');
      return;
    }
    setCepLoading(true);
    setCepNotice(null);
    try {
      const resp = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      if (!resp.ok) throw new Error('offline');
      const data = (await resp.json()) as {
        erro?: boolean;
        logradouro?: string;
        bairro?: string;
        localidade?: string;
        uf?: string;
      };
      if (data.erro) {
        setCepNotice('CEP não encontrado. Preencha os campos manualmente.');
      } else {
        onChange({
          ...value,
          street: data.logradouro || value.street,
          neighborhood: data.bairro || value.neighborhood,
          city: data.localidade || value.city,
          state: data.uf || value.state,
        });
        setCepNotice('Endereço preenchido pelo CEP.');
      }
    } catch {
      setCepNotice('Sem conexão com a internet no momento — preencha o endereço manualmente.');
    } finally {
      setCepLoading(false);
    }
  };

  const cnpjDigits = value.cnpj.replace(/\D/g, '');
  const cnpjError =
    cnpjDigits.length > 0 && !isValidCNPJ(value.cnpj) ? 'CNPJ inválido.' : undefined;
  const repCpfDigits = value.legalRepCpf.replace(/\D/g, '');
  const repCpfError =
    repCpfDigits.length > 0 && !isValidCPF(value.legalRepCpf) ? 'CPF inválido.' : undefined;

  return (
    <div className="space-y-6">
      {/* Identificação Fiscal */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <FormField label="Razão Social" required>
          <input
            type="text"
            required
            value={value.legalName}
            onChange={(e) => setField('legalName', e.target.value)}
            placeholder="ZiNC Decorações e Festas LTDA"
            className={inputCls}
          />
        </FormField>

        <FormField label="Nome Fantasia" required>
          <input
            type="text"
            required
            value={value.tradeName}
            onChange={(e) => setField('tradeName', e.target.value)}
            className={inputCls}
          />
        </FormField>

        <FormField label="CNPJ" required error={cnpjError}>
          <input
            type="text"
            required
            value={value.cnpj}
            onChange={(e) => setField('cnpj', e.target.value)}
            placeholder="00.000.000/0001-00"
            className={`${inputCls} font-mono`}
          />
        </FormField>

        <FormField label="Inscrição Estadual">
          <input
            type="text"
            value={value.stateRegistration}
            onChange={(e) => setField('stateRegistration', e.target.value)}
            placeholder="Isento ou número"
            className={inputCls}
          />
        </FormField>

        <FormField label="Inscrição Municipal">
          <input
            type="text"
            value={value.municipalRegistration}
            onChange={(e) => setField('municipalRegistration', e.target.value)}
            className={inputCls}
          />
        </FormField>

        <FormField label="Regime Tributário" required>
          <select
            value={value.taxRegime}
            onChange={(e) => setField('taxRegime', e.target.value)}
            className={inputCls}
          >
            <option value="MEI">MEI — Microempreendedor Individual</option>
            <option value="SIMPLES_NACIONAL">Simples Nacional</option>
            <option value="LUCRO_PRESUMIDO">Lucro Presumido</option>
            <option value="LUCRO_REAL">Lucro Real</option>
          </select>
        </FormField>

        <FormField label="CNAE Principal (opcional)">
          <input
            type="text"
            value={value.cnae}
            onChange={(e) => setField('cnae', e.target.value)}
            placeholder="7739-0/03"
            className={`${inputCls} font-mono`}
          />
        </FormField>

        <FormField label="Horário de funcionamento">
          <input
            type="text"
            value={value.openingHours}
            onChange={(e) => setField('openingHours', e.target.value)}
            className={inputCls}
          />
        </FormField>
      </div>

      {/* Endereço (com CEP opcional + manual offline) */}
      <div className="space-y-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
        <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          Endereço da Loja (permite digitação manual offline)
        </p>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 xl:grid-cols-4">
          <FormField label="CEP" hint={cepNotice ?? undefined}>
            <div className="flex gap-2">
              <input
                type="text"
                value={value.zipCode}
                onChange={(e) => setField('zipCode', e.target.value)}
                placeholder="00000-000"
                className={`${inputCls} font-mono`}
              />
              <button
                type="button"
                onClick={handleLookupCep}
                disabled={cepLoading}
                className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
              >
                <Search className="h-3.5 w-3.5" />
                {cepLoading ? '...' : 'Buscar'}
              </button>
            </div>
          </FormField>

          <FormField label="Logradouro / Rua" required className="md:col-span-2">
            <input
              type="text"
              required
              value={value.street}
              onChange={(e) => setField('street', e.target.value)}
              className={inputCls}
            />
          </FormField>

          <FormField label="Número" required>
            <input
              type="text"
              required
              value={value.number}
              onChange={(e) => setField('number', e.target.value)}
              className={inputCls}
            />
          </FormField>

          <FormField label="Complemento">
            <input
              type="text"
              value={value.complement}
              onChange={(e) => setField('complement', e.target.value)}
              className={inputCls}
            />
          </FormField>

          <FormField label="Bairro" required>
            <input
              type="text"
              required
              value={value.neighborhood}
              onChange={(e) => setField('neighborhood', e.target.value)}
              className={inputCls}
            />
          </FormField>

          <FormField label="Cidade" required>
            <input
              type="text"
              required
              value={value.city}
              onChange={(e) => setField('city', e.target.value)}
              className={inputCls}
            />
          </FormField>

          <FormField label="UF" required>
            <input
              type="text"
              required
              maxLength={2}
              value={value.state}
              onChange={(e) => setField('state', e.target.value.toUpperCase())}
              placeholder="SP"
              className={`${inputCls} uppercase`}
            />
          </FormField>
        </div>
      </div>

      {/* Contatos e Responsável Legal */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <FormField label="Telefone da loja" required>
          <input
            type="text"
            required
            value={value.phone}
            onChange={(e) => setField('phone', e.target.value)}
            placeholder="(11) 3333-4444"
            className={inputCls}
          />
        </FormField>

        <FormField label="WhatsApp Comercial">
          <input
            type="text"
            value={value.whatsapp}
            onChange={(e) => setField('whatsapp', e.target.value)}
            placeholder="(11) 99999-4444"
            className={inputCls}
          />
        </FormField>

        <FormField label="E-mail da empresa" required>
          <input
            type="email"
            required
            value={value.email}
            onChange={(e) => setField('email', e.target.value)}
            className={inputCls}
          />
        </FormField>

        <FormField label="Instagram">
          <input
            type="text"
            value={value.instagram}
            onChange={(e) => setField('instagram', e.target.value)}
            placeholder="@zincdecoracoes"
            className={inputCls}
          />
        </FormField>

        <FormField label="Site (opcional)">
          <input
            type="text"
            value={value.website}
            onChange={(e) => setField('website', e.target.value)}
            className={inputCls}
          />
        </FormField>

        <FormField label="Responsável Legal" required>
          <input
            type="text"
            required
            value={value.legalRepName}
            onChange={(e) => setField('legalRepName', e.target.value)}
            className={inputCls}
          />
        </FormField>

        <FormField label="CPF do Responsável Legal" required error={repCpfError}>
          <input
            type="text"
            required
            value={value.legalRepCpf}
            onChange={(e) => setField('legalRepCpf', e.target.value)}
            placeholder="000.000.000-00"
            className={`${inputCls} font-mono`}
          />
        </FormField>

        <FormField label="Cargo do Responsável" required>
          <input
            type="text"
            required
            value={value.legalRepRole}
            onChange={(e) => setField('legalRepRole', e.target.value)}
            className={inputCls}
          />
        </FormField>
      </div>

      {/* Logotipo com recorte e prévia */}
      <LogoUploaderCropper
        value={value.logoDataUrl}
        onChange={(dataUrl) => setField('logoDataUrl', dataUrl)}
      />

      {/* Pix & Dados Bancários */}
      <div className="space-y-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
        <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          Chave Pix Padrão e Dados Bancários (para QR Code e recibos da loja)
        </p>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <FormField label="Tipo de Chave Pix">
            <select
              value={value.pixKeyType}
              onChange={(e) => setField('pixKeyType', e.target.value)}
              className={inputCls}
            >
              <option value="CNPJ">CNPJ</option>
              <option value="EMAIL">E-mail</option>
              <option value="PHONE">Telefone</option>
              <option value="RANDOM">Chave Aleatória</option>
            </select>
          </FormField>
          <FormField label="Chave Pix">
            <input
              type="text"
              value={value.pixKey}
              onChange={(e) => setField('pixKey', e.target.value)}
              className={inputCls}
            />
          </FormField>
          <FormField label="Nome do Recebedor (Pix)">
            <input
              type="text"
              value={value.pixReceiverName}
              onChange={(e) => setField('pixReceiverName', e.target.value)}
              className={inputCls}
            />
          </FormField>
          <FormField label="Cidade (Pix)">
            <input
              type="text"
              value={value.pixCity}
              onChange={(e) => setField('pixCity', e.target.value)}
              className={inputCls}
            />
          </FormField>
        </div>

        <FormField label="Dados bancários opcionais (Banco, Agência, Conta)">
          <input
            type="text"
            value={value.bankDetails}
            onChange={(e) => setField('bankDetails', e.target.value)}
            placeholder="Ex.: Banco Cora · Ag 0001 · CC 12345-6"
            className={inputCls}
          />
        </FormField>
      </div>

      {/* Textos padrão de documentos */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <FormField label="Texto padrão de rodapé dos recibos">
          <textarea
            rows={3}
            value={value.receiptFooterText}
            onChange={(e) => setField('receiptFooterText', e.target.value)}
            className={`${inputCls} py-2`}
          />
        </FormField>
        <FormField label="Texto padrão para contratos de locação">
          <textarea
            rows={3}
            value={value.rentalContractDefaultText}
            onChange={(e) => setField('rentalContractDefaultText', e.target.value)}
            className={`${inputCls} py-2`}
          />
        </FormField>
        <FormField label="Texto padrão para contratos de encomenda">
          <textarea
            rows={3}
            value={value.orderContractDefaultText}
            onChange={(e) => setField('orderContractDefaultText', e.target.value)}
            className={`${inputCls} py-2`}
          />
        </FormField>
      </div>
    </div>
  );
}
