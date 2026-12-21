#Include "Protheus.ch"

// Compara pedido, nota e aceite, sem gravar nas tabelas do ERP.
User Function EDYCONF(nPedido, nNota, nAceito, nUnitCent)
    Local nSaldo := 0
    Local lConcilia := .F.
    If ValType(nPedido) <> "N" .Or. ValType(nNota) <> "N" .Or. ValType(nAceito) <> "N" .Or. ValType(nUnitCent) <> "N"
        Return { .F., 0, 0 }
    EndIf
    If nPedido <= 0 .Or. nNota <= 0 .Or. nUnitCent <= 0 .Or. nAceito < 0
        Return { .F., 0, 0 }
    EndIf
    nSaldo := nNota - nAceito
    lConcilia := nPedido == nNota .And. nSaldo == 0
Return { lConcilia, nSaldo, IIf(lConcilia, nNota * nUnitCent, 0) }
