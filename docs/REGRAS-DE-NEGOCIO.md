# Regras de negócio

O que foi testado e como está em [TESTES.md](TESTES.md).

## Gasto

1. Gasto do município é o que ele declarou ao Tesouro. Soma de contratos não é
   gasto.
2. Ano fechado: valor **pago**, da Declaração de Contas Anuais (DCA).
3. Ano em andamento: relatório bimestral (RREO) mais recente. Total pago; por
   área, valor **liquidado**, único disponível. A tela informa a diferença.
4. Se o mesmo ano tem DCA e RREO, vale a DCA. Entre bimestres, o último.
5. Despesa intraorçamentária (um órgão do município pagando outro) fica fora.
6. Subfunção é detalhe da área, nunca somada a ela.
7. Valor por habitante usa a população mais recente do IBGE.

## Contratos e licitações

8. Só entram compras declaradas como municipais. No DF, também as distritais.
9. Contrato de receita aparece marcado e não entra em somas de despesa.
10. O vínculo entre contrato e licitação usa o número da compra no PNCP.
11. Valor de contrato é o combinado, não o que foi pago.

## Eleitos

12. Só quem o TSE totalizou como eleito. Suplente não entra.
13. O gasto é ligado à instituição (Prefeitura ou Câmara) e ao mandato, com
    aviso de que não indica quem autorizou cada despesa.

## Veículos, máquinas e equipamentos

14. A classificação usa termos fixos do texto oficial. O termo encontrado é
    guardado e mostrado.
15. Aluguel prevalece sobre manutenção e sobre combustível citado depois dele.
    Se o combustível vem primeiro ("combustível para veículos locados"), o
    registro é de combustível. Aluguel de imóvel, como garagem da frota, fica fora.
    Peça ou pneu "para veículo" é manutenção.
16. Compra revogada, anulada, deserta ou fracassada não entra.
17. Registro de preços é marcado: o município pode comprar menos ou nada.
18. Contrato ligado a uma licitação já listada não é contado de novo.

## Transparência e privacidade

19. Tema sem dado informa o motivo: não buscado, fonte falhou, sem registro na
    fonte ou sem base nacional.
20. CPF só aparece mascarado. Não é possível buscar por CPF.
21. O registro bruto (`rawData`) só é visível para operadores.
22. A plataforma não aponta culpados nem irregularidades.
23. Razão social de MEI traz o CPF no fim do nome; ele também sai mascarado.
24. Constar no CEIS ou no CNEP é mostrado como fato, com órgão, prazo e alcance,
    e com o aviso de que não torna o contrato irregular.
25. Na prefeitura, vale a eleição mais recente: a suplementar substitui a chapa
    anterior.
26. Estatal do estado não é gasto do município, mesmo que o PNCP diga que é.
27. Patrocínio recebido, venda da folha a um banco, uso pago de espaço público e
    venda de bens são dinheiro que entra: não somam como gasto, mesmo que o PNCP
    os registre como despesa. A tela avisa quando a classificação é nossa.
