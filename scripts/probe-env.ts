// Gives the panel's MediaInfo engine the same require it gets inside CEP.
declare const require: any;
(globalThis as any).window = { cep_node: { require } };
