import type {PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {
  AppError,
  ErrorCode,
  formatCpfOrCnpj,
  isValidCNPJ,
  isValidCPF,
  stripDocument,
} from '@zinc/shared';
import {z} from 'zod';
import {writeAuditLog} from '../security/audit.js';
import {requirePermission} from '../security/auth-middleware.js';
import {verifySecret} from '../security/crypto.js';

function validateLogoUrl(val: string | null | undefined): boolean {
  if (!val) return true;
  if (val.length > 1_500_000) return false;
  return /^data:image\/(png|jpeg|jpg|webp);base64,[a-zA-Z0-9+/=]+$/i.test(val);
}

const companyUpdateSchema = z.object({
  legalName: z.string().trim().min(2, 'Informe a razão social.'),
  tradeName: z.string().trim().min(2, 'Informe o nome fantasia.'),
  cnpj: z.string().trim().min(14, 'Informe o CNPJ da empresa.'),
  stateRegistration: z.string().trim().optional().nullable(),
  municipalRegistration: z.string().trim().optional().nullable(),
  taxRegime: z.string().trim().min(2, 'Selecione o regime tributário.'),
  cnae: z.string().trim().optional().nullable(),
  zipCode: z.string().trim().optional().nullable(),
  street: z.string().trim().min(2, 'Informe o logradouro.'),
  number: z.string().trim().min(1, 'Informe o número.'),
  complement: z.string().trim().optional().nullable(),
  neighborhood: z.string().trim().min(2, 'Informe o bairro.'),
  city: z.string().trim().min(2, 'Informe a cidade.'),
  state: z.string().trim().length(2, 'Informe a UF com 2 letras.').toUpperCase(),
  phone: z.string().trim().min(8, 'Informe o telefone.'),
  whatsapp: z.string().trim().optional().nullable(),
  email: z.string().trim().email('Informe um e-mail válido.').toLowerCase(),
  website: z.string().trim().optional().nullable(),
  instagram: z.string().trim().optional().nullable(),
  logoDataUrl: z.string().optional().nullable(),
  legalRepName: z.string().trim().min(2, 'Informe o responsável legal.'),
  legalRepCpf: z.string().trim().min(11, 'Informe o CPF do responsável legal.'),
  legalRepRole: z.string().trim().min(2, 'Informe o cargo do responsável legal.'),
  openingHours: z.string().trim().optional().nullable(),
  pixKeyType: z.string().trim().optional().nullable(),
  pixKey: z.string().trim().optional().nullable(),
  pixReceiverName: z.string().trim().optional().nullable(),
  pixCity: z.string().trim().optional().nullable(),
  bankDetails: z.string().trim().optional().nullable(),
  receiptFooterText: z.string().trim().optional().nullable(),
  rentalContractDefaultText: z.string().trim().optional().nullable(),
  orderContractDefaultText: z.string().trim().optional().nullable(),
  ownerConfirmationPassword: z.string().optional(),
});

export function registerCompanyRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  app.get(
    '/api/v1/company',
    {preHandler: requirePermission(prisma, 'admin:company')},
    async (_request, reply) => {
      const company = await prisma.company.findUnique({
        where: {id: 'zinc-loja-unica'},
      });

      if (!company) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Cadastro da empresa ainda não inicializado.',
        });
      }

      return reply.status(200).send({company});
    },
  );

  app.put(
    '/api/v1/company',
    {preHandler: requirePermission(prisma, 'admin:company')},
    async (request, reply) => {
      const parsed = companyUpdateSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados inválidos no cadastro da empresa.',
          details: parsed.error.issues,
        });
      }

      const data = parsed.data;
      if (!isValidCNPJ(data.cnpj)) {
        throw new AppError({
          code: ErrorCode.INVALID_DOCUMENT,
          message: 'O CNPJ informado para a empresa é inválido.',
        });
      }
      if (!isValidCPF(data.legalRepCpf)) {
        throw new AppError({
          code: ErrorCode.INVALID_DOCUMENT,
          message: 'O CPF do responsável legal é inválido.',
        });
      }
      if (!validateLogoUrl(data.logoDataUrl)) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Formato de imagem do logotipo inválido ou acima do limite.',
        });
      }

      const actor = request.authUser!;
      const before = await prisma.company.findUnique({where: {id: 'zinc-loja-unica'}});
      const normalizedCnpj = formatCpfOrCnpj(stripDocument(data.cnpj));
      const normalizedRepCpf = formatCpfOrCnpj(stripDocument(data.legalRepCpf));

      const sensitiveChanged =
        Boolean(before?.setupCompleted) &&
        (before?.cnpj !== normalizedCnpj ||
          before?.legalName !== data.legalName ||
          before?.taxRegime !== data.taxRegime);

      if (sensitiveChanged) {
        if (!actor.isOwner && !actor.permissionSet.has('admin:company_sensitive')) {
          throw new AppError({
            code: ErrorCode.FORBIDDEN,
            message:
              'Somente o Dono ou usuário autorizado pode alterar CNPJ, Razão Social ou Regime Tributário.',
            statusCode: 403,
          });
        }

        if (!data.ownerConfirmationPassword) {
          throw new AppError({
            code: ErrorCode.BUSINESS_RULE_ERROR,
            message:
              'Alteração de CNPJ, Razão Social ou Regime Tributário exige confirmar sua senha.',
            statusCode: 422,
          });
        }

        const actorUser = await prisma.user.findUnique({where: {id: actor.userId}});
        const passOk = await verifySecret(actorUser?.passwordHash, data.ownerConfirmationPassword);
        if (!passOk) {
          throw new AppError({
            code: ErrorCode.UNAUTHORIZED,
            message: 'Senha de confirmação do Dono incorreta.',
            statusCode: 401,
          });
        }
      }

      const updated = await prisma.company.update({
        where: {id: 'zinc-loja-unica'},
        data: {
          legalName: data.legalName,
          tradeName: data.tradeName,
          cnpj: normalizedCnpj,
          stateRegistration: data.stateRegistration || null,
          municipalRegistration: data.municipalRegistration || null,
          taxRegime: data.taxRegime,
          cnae: data.cnae || null,
          zipCode: data.zipCode || null,
          street: data.street,
          number: data.number,
          complement: data.complement || null,
          neighborhood: data.neighborhood,
          city: data.city,
          state: data.state,
          phone: data.phone,
          whatsapp: data.whatsapp || null,
          email: data.email,
          website: data.website || null,
          instagram: data.instagram || null,
          logoDataUrl: data.logoDataUrl !== undefined ? data.logoDataUrl : (before?.logoDataUrl ?? null),
          legalRepName: data.legalRepName,
          legalRepCpf: normalizedRepCpf,
          legalRepRole: data.legalRepRole,
          openingHours: data.openingHours || null,
          pixKeyType: data.pixKeyType || null,
          pixKey: data.pixKey || null,
          pixReceiverName: data.pixReceiverName || null,
          pixCity: data.pixCity || null,
          bankDetails: data.bankDetails || null,
          receiptFooterText: data.receiptFooterText || null,
          rentalContractDefaultText: data.rentalContractDefaultText || null,
          orderContractDefaultText: data.orderContractDefaultText || null,
          setupCompleted: true,
        },
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: sensitiveChanged ? 'COMPANY_SENSITIVE_CHANGE' : 'COMPANY_UPDATED',
        entityType: 'Company',
        entityId: updated.id,
        summary: sensitiveChanged
          ? `Alteração cadastral sensível (CNPJ/Razão Social/Regime) da ${updated.tradeName} confirmada por ${actor.name}.`
          : `Cadastro da empresa ${updated.tradeName} atualizado por ${actor.name}.`,
        before,
        after: updated,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return reply.status(200).send({company: updated});
    },
  );
}
